// One track of a Metal Gear Solid .sm song: 4-byte events [velocity, gate, step, note], as the
// sound driver reads them (FoxdieTeam/mgs_reversing, module/sound; docs/konami-mgs.md).
import {Modulation} from "./mgs-lfo";
import {ADSR, BEND, CC, GLIDE, NOTE_OFF, NOTE_ON, PROGRAM, RELEASE_CUT, SLUR} from "./seq";
import type {Track, TrackOut} from "./tracks";

/** Notes from here up are drums: instrument DRUMS + (note - DRUM_NOTE), played as note 36. */
export const DRUM_NOTE = 0x48;
/** The driver's `wavs`. The European game sets 0x4E; the decompilation and Integral 0x4F. */
export const DRUMS = 0x4e;
export const DRUMS_US = 0x4f;
/** Marks an ADSR override as also making that part of the envelope linear. */
export const LINEAR = 0x100;

const signed = (v: number): number => (v << 24) >> 24;
const panAt = (v: number): number => Math.max(0, Math.min(40, signed(v) + 20));
/** Driver pan gains (0 left, 20 centre, 40 right) of the right side. */
const PAN = [
  0, 2, 4, 7, 10, 13, 16, 20, 24, 28, 32, 36, 40, 45, 50, 55, 60, 65, 70, 75, 80, 84, 88, 92, 96,
  100, 104, 107, 110, 112, 114, 116, 118, 120, 122, 123, 124, 125, 126, 127, 127,
];
/** The driver pan (0 to 40) nearest to each CC 10 value. */
export const PAN_AT = Array.from({length: 128}, (_, cc) => {
  const near = (p: number) => Math.abs(panCc(p) - cc);
  return PAN.reduce((best, _v, i) => (near(i) < near(best) ? i : best), 20);
});
/** How much louder than centre the driver's louder side is, for each CC 10 value. */
export const PAN_LEVEL = PAN_AT.map((p) => Math.max(PAN[p], PAN[40 - p]) / PAN[20]);
/** The CC 10 value with the same ratio between the sides as a driver pan. */
function panCc(p: number): number {
  const [l, r] = [PAN[40 - p], PAN[p]];
  return Math.round(r <= l ? (64 * r) / l : 127 - (63 * l) / r);
}

interface Fade {
  from: number;
  to: number;
  len: number;
  at: number;
}
const fadeTo = (from: number, to: number, len: number): Fade | null =>
  len ? {from, to, len, at: 0} : null;
const fadeValue = (f: Fade): number => Math.round(f.from + ((f.to - f.from) * ++f.at) / f.len);

interface Repeat {
  start: number;
  /** Song tick of the start, for the loop mark of an endless one. */
  tick: number;
  count: number;
  vol: number;
  pitch: number;
}

/**
 * Songs keep reverb on for every voice; an effect starts dry and, if its kind is 0, F6/F7 switch
 * it.
 */
export interface Echo {
  start: number;
  toggle: boolean;
}
export const SONG_ECHO: Echo = {start: 127, toggle: false};

export class SmTrack implements Track {
  tick = 0;
  loopTick = 0;
  jumped = false;
  done = false;
  /** Song ticks per step of this track (its tempo against the song's). */
  protected scale = 1;
  private at = 0;
  private wait = 1;
  private gate = 0;
  private gatePct = 0;
  protected held = -1;
  protected inst = 0;
  private trans = 0;
  private detune = 0;
  private bend = 0;
  private track = 127;
  private pan = 20;
  private volFade: Fade | null = null;
  private panFade: Fade | null = null;
  private sweep: {hold: number; len: number; key: number} | null = null;
  /** E5: each note starts `from` semitones off and slides back after `hold` steps over `len`. */
  protected slide: {hold: number; len: number; from: number} | null = null;
  private reps: Repeat[] = [0, 1].map(() => ({start: -1, tick: 0, count: 0, vol: 0, pitch: 0}));
  private song = -1;
  private songTick = 0;
  private bracket = {start: -1, after: -1, pass: 0};
  private started = false;
  private readonly mod = new Modulation();

  constructor(
    private readonly d: Uint8Array,
    private p: number,
    protected readonly tempo: number,
    private readonly echo: Echo = SONG_ECHO,
    private readonly drums = DRUMS,
  ) {}

  step(out: TrackOut): void {
    if (!this.started) {
      this.started = true;
      out.emit(CC, 91, this.echo.start);
    }
    if (--this.wait <= 0) this.read(out);
    else this.hold(out);
    if (this.done) return;
    this.sweepStart();
    this.fade(out);
    this.at += this.scale;
    this.tick = Math.round(this.at);
  }

  release(out: TrackOut): void {
    this.keyOff(out);
  }

  private keyOff(out: TrackOut): void {
    if (this.held >= 0) out.emit(NOTE_OFF, this.held);
    this.held = -1;
  }

  protected stop(out: TrackOut): void {
    this.keyOff(out);
    this.done = true;
  }

  /** A step inside a note: the gate runs out, a pending sweep starts. */
  private hold(out: TrackOut): void {
    // on the last step of a note that will not tie, the driver hurries any slow release
    if (this.wait === 1 && this.gatePct < 100) out.emit(ADSR, RELEASE_CUT);
    if (this.gate > 0 && --this.gate === 0) this.keyOff(out);
    const s = this.sweep;
    if (!s) return;
    if (--s.hold > 0) return;
    const len = Math.max(1, Math.round(s.len * this.scale));
    if (this.held >= 0) out.emit(GLIDE, s.key - this.held, len);
    this.sweep = null;
  }

  /** A sweep event follows its note and runs while the note does. */
  protected sweepStart(): void {
    const d = this.d;
    if (this.sweep || d[this.p + 3] !== 0xe4) return;
    this.sweep = {hold: d[this.p + 2], len: d[this.p + 1], key: d[this.p] + this.trans};
    this.p += 4;
  }

  private fade(out: TrackOut): void {
    const v = this.volFade;
    if (v) {
      out.emit(CC, 7, (this.track = fadeValue(v)));
      if (v.at >= v.len) this.volFade = null;
    }
    const p = this.panFade;
    if (p) {
      out.emit(CC, 10, panCc((this.pan = fadeValue(p))));
      if (p.at >= p.len) this.panFade = null;
    }
  }

  private read(out: TrackOut): void {
    const d = this.d;
    for (let n = 0; n < 256 && this.p + 4 <= d.length; n++) {
      const [vel, gate, step, note] = d.subarray(this.p, this.p + 4);
      this.p += 4;
      if (note === 0 || note === 0xff) return this.stop(out);
      if (note < 0x80) return this.note(out, note, step, gate, vel & 0x7f);
      if (note === 0xf2) {
        this.keyOff(out);
        return this.timing(step, 0);
      }
      if (note === 0xf3) return this.timing(step, gate);
      this.command(out, note, step, gate, vel);
      if (this.done) return;
    }
    this.stop(out);
  }

  private timing(step: number, gatePct: number): void {
    this.wait = step || 256;
    this.gatePct = gatePct;
    this.gate = gatePct ? Math.max(1, Math.floor((gatePct * this.wait) / 100)) : 0;
  }

  private note(out: TrackOut, note: number, step: number, gate: number, vel: number): void {
    // a gate of 100 or more on the note before ties this one to it: new pitch, no key on
    const tied = this.gatePct > 99 || !vel;
    this.timing(step, gate);
    this.sweep = null;
    const drum = note >= DRUM_NOTE;
    if (drum) this.program(out, this.drums + note - DRUM_NOTE);
    const [r1, r2] = this.reps;
    const pitch = ((drum ? 36 : note) + this.trans) * 256 + this.detune + r1.pitch + r2.pitch;
    const key = Math.max(0, Math.min(127, Math.round(pitch / 256)));
    const bend = Math.round((pitch - key * 256) * 16);
    if (bend !== this.bend) out.emit(BEND, (this.bend = bend));
    const loud = Math.max(0, Math.min(127, vel + r1.vol + r2.vol));
    // a tie with nothing sounding stays quiet; one to no volume just ends the note
    if (tied && (this.held < 0 || !loud)) return this.keyOff(out);
    if (tied) out.emit(SLUR, 0);
    this.keyOff(out);
    if (!loud) return;
    const start = this.slideStart(key);
    this.mod.arm(out);
    out.emit(NOTE_ON, start, loud);
    this.held = start;
  }

  /** The key a note starts on; with a slide set, the slide back to `key` is queued. */
  protected slideStart(key: number): number {
    const s = this.slide;
    if (!s) return key;
    const start = Math.max(0, Math.min(127, key + s.from));
    if (start !== key) this.sweep = {hold: s.hold, len: s.len, key};
    return start;
  }

  /** Choosing an instrument also drops the track's envelope overrides. */
  protected program(out: TrackOut, inst: number): void {
    out.emit(ADSR, 0, 0);
    if (inst !== this.inst) out.emit(PROGRAM, inst);
    this.inst = inst;
  }

  protected command(out: TrackOut, op: number, a: number, b: number, c: number): void {
    switch (op) {
      case 0xd0:
        this.scale = this.tempo / (a || this.tempo);
        break;
      case 0xd2:
      case 0xd3:
      case 0xd4:
        this.keyOff(out);
        this.program(out, a);
        break;
      case 0xdf:
        this.trans = signed(a);
        break;
      case 0xe0:
        this.detune = signed(a) * 4;
        break;
      case 0xe1:
      case 0xe2:
      case 0xe3:
        this.mod.command(op, a, b, c);
        break;
      case 0xe5:
        this.slide = b ? {hold: a, len: b, from: -signed(c)} : null;
        break;
      default:
        this.level(out, op, a, b, c);
    }
  }

  /** Volume, envelope, pan and echo. */
  private level(out: TrackOut, op: number, a: number, b: number, c: number): void {
    switch (op) {
      case 0xd5:
        this.volFade = null;
        out.emit(CC, 7, (this.track = a >> 1));
        break;
      case 0xd6:
        this.volFade = fadeTo(this.track, b >> 1, a);
        break;
      case 0xd7:
        out.emit(ADSR, 1, LINEAR | (127 - (a & 0x7f)));
        out.emit(ADSR, 2, 15 - (b & 0xf));
        out.emit(ADSR, 3, c & 0xf);
        break;
      case 0xd8:
        out.emit(ADSR, 4, LINEAR | (127 - (a & 0x7f)));
        break;
      case 0xd9:
        out.emit(ADSR, 5, LINEAR | (31 - (a & 0x1f)));
        break;
      case 0xdd:
        this.panFade = null;
        out.emit(CC, 10, panCc((this.pan = panAt(b))));
        break;
      case 0xde:
        this.panFade = fadeTo(this.pan, panAt(b), a);
        break;
      case 0xf6:
      case 0xf7:
        if (this.echo.toggle) out.emit(CC, 91, op === 0xf6 ? 127 : 0);
        break;
      default:
        this.flow(out, op, a, b, c);
    }
  }

  /** Two counted loops with volume and pitch steps, the song loop and repeat brackets. */
  protected flow(out: TrackOut, op: number, a: number, b: number, c: number): void {
    const r = this.reps[op < 0xe9 ? 0 : 1];
    if (op === 0xe7 || op === 0xe9)
      Object.assign(r, {start: this.p, tick: this.tick, count: 0, vol: 0, pitch: 0});
    else if (op === 0xe8 || op === 0xea) this.again(r, a, b, c);
    else if (op === 0xeb) [this.song, this.songTick] = [this.p, this.tick];
    else if (op === 0xec) {
      if (this.song >= 0) this.jump(this.song, this.songTick);
      else this.keyOff(out);
    } else if (op === 0xed) Object.assign(this.bracket, {start: this.p, pass: 0});
    else if (op === 0xee) this.repeatEnd();
    else out.skip(op.toString(16));
  }

  /** The end of a counted loop; a count of 0 loops for good. */
  private again(r: Repeat, count: number, vol: number, pitch: number): void {
    if (r.start < 0) return;
    if (++r.count === count && count) {
      r.vol = r.pitch = 0;
      return;
    }
    r.vol += signed(vol);
    r.pitch += signed(pitch) * 8;
    if (count) this.p = r.start;
    else this.jump(r.start, r.tick);
  }

  /** Repeat bracket ends: first goes on, second goes back to the start, third skips to it. */
  private repeatEnd(): void {
    const k = this.bracket;
    if (k.start < 0) return;
    if (k.pass === 0) k.pass = 1;
    else if (k.pass === 1) {
      k.pass = 2;
      k.after = this.p;
      this.p = k.start;
    } else {
      k.pass = 1;
      this.p = k.after;
    }
  }

  private jump(to: number, from: number): void {
    this.p = to;
    this.loopTick = from;
    this.jumped = true;
  }
}
