import {BEND, CC, NOTE_OFF, NOTE_ON, PROGRAM, type SeqEvent, type Sequence} from "@psx/formats/seq";
import type {Program, Tone} from "@psx/formats/vab";
import type {Spu} from "@psx/spu/spu";
import type {Voice} from "@psx/spu/voice";
import {AUDITION, type Channel, CHANNELS, freshChannel, perChannel} from "./channel";
import {clamp, type Desk, type SoundDriver} from "./driver";
import {driverFor} from "./drivers";
import type {Bank, ReverbMode} from "./types";

/** Channels, controllers and voice allocation; the song's driver decides the rest. */
export class Sequencer implements Desk {
  readonly ch: Channel[] = perChannel(freshChannel);
  bank: Bank | null = null;
  driver: SoundDriver = driverFor(this, null, null);
  mute = 0;
  reverbMode: ReverbMode = "tone";
  /** CC 91 is a reverb switch in the formats with linear volumes. */
  private reverbSwitch = false;
  private clock = 0;

  constructor(readonly spu: Spu) {}

  load(seq: Sequence | null, bank: Bank | null): void {
    this.bank = bank;
    this.reverbSwitch = !!seq?.linear;
    this.driver = driverFor(this, seq, bank);
  }

  reset(): void {
    for (let i = 0; i < this.ch.length; i++) this.ch[i] = freshChannel();
    this.driver.reset();
    for (const v of this.spu.voices) v.kill();
  }

  event(e: SeqEvent, silent: boolean): void {
    switch (e.kind) {
      case NOTE_ON:
        if (!silent) this.noteOn(e.ch, e.a, e.b);
        this.driver.noteDone?.(e.ch);
        break;
      case NOTE_OFF:
        this.noteOff(e.ch, e.a);
        break;
      case CC:
        this.control(e.ch, e.a, e.b);
        break;
      case PROGRAM:
        this.ch[e.ch].program = e.a;
        break;
      case BEND:
        this.ch[e.ch].bend = e.a;
        this.refresh(e.ch);
        break;
      default:
        this.driver.event?.(e);
    }
  }

  noteOn(c: number, note: number, vel: number, bank: Bank | null = this.bank): void {
    if (bank) this.driver.noteOn(c, note, vel, bank);
  }

  /** Starts a voice on one tone of the channel's program, if the bank has its sample. */
  keyTone(
    c: number,
    t: Tone,
    prog: Program,
    bank: Bank,
    note: number,
    vel: number,
    own?: Voice,
  ): void {
    const start = bank.vagOffsets[t.vag];
    if (start === undefined || !bank.vagSizes[t.vag]) return;
    const v = own ?? this.alloc();
    const [a1, a2] = this.driver.adsr(c, t);
    v.keyOn(bank.vb, start + Math.min(t.skip ?? 0, bank.vagSizes[t.vag] - 16), a1, a2);
    if (t.loop !== undefined) v.repeat = t.loop;
    v.ch = c;
    v.note = note;
    v.vel = vel;
    v.tone = t;
    v.prog = prog;
    v.vag = t.vag;
    v.bankGain = bank.mvol / 127;
    v.keyed = true;
    v.sustained = false;
    v.startedAt = ++this.clock;
    this.driver.started?.(v, bank);
    this.apply(v);
  }

  noteOff(c: number, note: number): void {
    const {sustain} = this.ch[c];
    if (!sustain) this.driver.noteOff?.(c, note);
    for (const v of this.spu.voices) {
      if (!v.on || !v.keyed || v.ch !== c || v.note !== note) continue;
      if (this.driver.holds?.(v)) continue;
      if (sustain) v.sustained = true;
      else v.keyOff();
    }
  }

  releaseChannel(c: number): void {
    for (const v of this.spu.voices) if (v.on && v.ch === c) v.keyOff();
  }

  releaseSong(): void {
    for (const v of this.spu.voices) if (v.on && v.ch !== AUDITION) v.keyOff();
  }

  control(c: number, n: number, val: number): void {
    const s = this.ch[c];
    this.driver.control?.(c, n, val);
    switch (n) {
      case 7:
        s.vol = val;
        break;
      case 10:
        s.pan = val;
        break;
      case 11:
        s.expr = val;
        break;
      case 91:
        if (this.reverbSwitch) s.rev = val >= 64;
        break;
      case 64:
        this.setSustain(c, val >= 64);
        return;
      case 120:
      case 123:
        this.releaseChannel(c);
        return;
      case 121:
        s.expr = 127;
        s.bend = 0;
        s.sustain = false;
        break;
      default:
        return;
    }
    this.refresh(c);
  }

  private setSustain(c: number, down: boolean): void {
    this.ch[c].sustain = down;
    if (down) return;
    for (const v of this.spu.voices) if (v.on && v.ch === c && v.sustained) v.keyOff();
  }

  refresh(c = -1): void {
    for (const v of this.spu.voices) if (v.on && (c < 0 || v.ch === c)) this.apply(v);
  }

  /** Recomputes volume, pan, pitch and reverb send for a sounding voice. */
  apply(v: Voice): void {
    const t = v.tone;
    const p = v.prog;
    if (!t || !p) return;
    const mix = this.driver.mix(v);
    const muted = v.ch < CHANNELS && (this.mute >>> v.ch) & 1;
    const level = muted
      ? 0
      : (v.vel / 127)
        * (t.vol / 127)
        * (p.mvol / 127)
        * (clamp(mix.vol, 0, 128) / 127)
        * (mix.expr / 127)
        * v.bankGain;
    const pan = clamp(mix.pan + (t.pan - 64) + (p.mpan - 64), 0, 127);
    [v.volL, v.volR] = this.driver.levels(v, t, pan, mix, level);
    v.pitch = clamp(this.driver.pitch(v, t), 0, 0x3fff);
    v.reverb =
      this.reverbMode === "all"
      || (this.reverbMode === "tone" && (this.ch[v.ch].rev ?? (t.mode & 4) !== 0));
  }

  /** Free voice, else the quietest released voice, else the oldest held one. */
  alloc(): Voice {
    let best = this.spu.voices[0];
    let score = Infinity;
    for (const v of this.spu.voices) {
      if (!v.on) return v;
      const s = v.keyed ? 1e7 + v.startedAt : v.env.level;
      if (s < score) {
        score = s;
        best = v;
      }
    }
    best.kill();
    return best;
  }
}
