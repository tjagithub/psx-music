import {
  ADSR,
  ATTACK_MODE,
  BEND,
  CC,
  GLIDE,
  LFO,
  LFO_PAN,
  LFO_RDM,
  LFO_TREM,
  LFO_VIB,
  NOTE_OFF,
  NOTE_ON,
  PROGRAM,
  REFRESH,
  RELEASE_CUT,
  RELEASE_MODE,
  type SeqEvent,
  SLUR,
  SUSTAIN_MODE,
  TONE_EDIT,
} from "@psx/formats/seq";
import {LINEAR} from "@psx/formats/mgs-track";
import type {Program, Tone} from "@psx/formats/vab";
import type {Spu} from "@psx/spu/spu";
import type {Voice} from "@psx/spu/voice";
import {
  freshLfo,
  type Lfo,
  lfoEvent,
  lfoSongTick,
  lfoTick,
  panSwing,
  restartLfo,
  tremolo,
  vibrato,
  volumeSwing,
} from "./driver-lfo";
import {Kcet} from "./kcet";
import {fineSemis} from "./konami-lfo";
import type {Bank, ReverbMode} from "./types";

export const CHANNELS = 32;
/** The controllers control() acts on. */
export const HANDLED_CC = new Set([1, 2, 7, 10, 11, 64, 91, 120, 121, 123]);
export const AUDITION = CHANNELS;

export interface Channel {
  program: number;
  vol: number;
  expr: number;
  pan: number;
  bend: number;
  sustain: boolean;
  /** Driver ADSR overrides by event field - 1 (-1 = use the tone's), applied at key on. */
  adsr: number[];
  /** Driver reverb switch; null = use the tone's flag. */
  rev: boolean | null;
  /** Driver vibrato depth (CC1) and LFO step per 60 Hz tick (CC2; 16 in every SSsq channel entry). */
  mod: number;
  lfoRate: number;
  /** Driver LFOs (AKAO): vibrato, tremolo, auto-pan. */
  lfo: Lfo[];
  /** The next note-off and note-on slur (SLUR event). */
  slur: boolean;
  /** Notes taken over by a slur so far. */
  slurs: number;
}

/** AR, DR, SL, SR, RR, an unused slot (RELEASE_CUT), then the attack, sustain and release modes. */
export const freshAdsr = (): number[] => Array(RELEASE_MODE).fill(-1);

const freshChannel = (): Channel => ({
  program: 0,
  vol: 127,
  expr: 127,
  pan: 64,
  bend: 0,
  sustain: false,
  adsr: freshAdsr(),
  rev: null,
  mod: 0,
  lfoRate: 16,
  lfo: [freshLfo(), freshLfo(), freshLfo(), freshLfo()],
  slur: false,
  slurs: 0,
});

/** Replaces ADSR register fields with the overrides that are set. */
export function overrideAdsr(a1: number, a2: number, o: number[]): [number, number] {
  if (o[0] >= 0) a1 = (a1 & ~0x7f00) | ((o[0] & 0x7f) << 8);
  // MGS overrides also set the curve: linear attack, linear falling sustain, linear release
  if (o[0] >= 0 && o[0] & LINEAR) a1 &= ~0x8000;
  if (o[3] >= 0 && o[3] & LINEAR) a2 = (a2 & ~0xe000) | 0x4000;
  if (o[4] >= 0 && o[4] & LINEAR) a2 &= ~0x20;
  if (o[1] >= 0) a1 = (a1 & ~0xf0) | ((o[1] & 0xf) << 4);
  if (o[2] >= 0) a1 = (a1 & ~0xf) | (o[2] & 0xf);
  if (o[3] >= 0) a2 = (a2 & ~0x1fc0) | ((o[3] & 0x7f) << 6);
  if (o[4] >= 0) a2 = (a2 & ~0x1f) | (o[4] & 0x1f);
  return overrideModes(a1, a2, o);
}

function overrideModes(a1: number, a2: number, o: number[]): [number, number] {
  const [attack, sustain, release] = [ATTACK_MODE, SUSTAIN_MODE, RELEASE_MODE].map((f) => o[f - 1]);
  if (attack >= 0) a1 = (a1 & ~0x8000) | ((attack & 4) << 13);
  if (sustain >= 0) a2 = (a2 & ~0xc000) | ((sustain & 6) << 13);
  if (release >= 0) a2 = (a2 & ~0x20) | ((release & 4) << 3);
  return [a1, a2];
}
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
/** Pitch register for semitones above a tone's root (0x1000 plays the sample at its own rate). */
const register = (semis: number): number => Math.round(0x1000 * 2 ** (semis / 12));

/** Crystal Dynamics' pan: channel, then tone; a pan to the right sets left from what right has. */
function squarePan(...pans: number[]): [left: number, right: number] {
  let [l, r] = [1, 1];
  for (const p of pans) {
    if (p > 64) l = (r * ((128 - p) ** 2 - 1)) / 4096;
    else if (p < 63) r = (l * ((p + 1) ** 2 + 1)) / 4096;
  }
  return [l, r];
}

/** Libsnd-style MIDI interpretation: channels, programs, tone layering and voice allocation. */
export class Sequencer {
  readonly ch: Channel[] = Array.from({length: CHANNELS + 1}, freshChannel);
  bank: Bank | null = null;
  mute = 0;
  /** Driver formats (FFT…) use linear volumes; libsnd squares the final voice volume. */
  linear = false;
  mono = false;
  panLevel: number[] | undefined;
  panSides: [number[], number[]] | undefined;
  gain = 1;
  /** Crystal Dynamics' mix (see Sequence.latched). */
  latched = false;
  /** Konami's KCET driver state, for its songs. */
  kcet: Kcet | null = null;
  reverbMode: ReverbMode = "tone";
  private clock = 0;

  constructor(readonly spu: Spu) {}

  reset(): void {
    for (let i = 0; i < this.ch.length; i++) this.ch[i] = freshChannel();
    if (this.kcet) this.kcet = new Kcet();
    for (const v of this.spu.voices) v.kill();
  }

  event(e: SeqEvent, silent: boolean): void {
    switch (e.kind) {
      case NOTE_ON:
        if (!silent) this.noteOn(e.ch, e.a, e.b);
        this.ch[e.ch].slur = false;
        break;
      case GLIDE:
        this.glideTo(e.ch, e.a, e.b);
        break;
      case SLUR:
        this.ch[e.ch].slur = true;
        break;
      case LFO:
        lfoEvent(this.ch[e.ch].lfo[e.a >> 3], e.a & 7, e.b);
        this.refresh(e.ch);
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
      case TONE_EDIT:
        this.editTone(e.ch, e.a, e.b);
        break;
      case REFRESH:
        this.latch(e.ch);
        break;
      case ADSR:
        if (e.a === RELEASE_CUT) this.cutRelease(e.ch, e.b);
        else if (e.a === 0) this.ch[e.ch].adsr.fill(-1);
        else this.ch[e.ch].adsr[e.a - 1] = e.b;
        break;
    }
  }

  noteOn(c: number, note: number, vel: number, bank: Bank | null = this.bank): void {
    if (!bank) return;
    if (this.ch[c].slur && this.slurTo(c, note, vel)) return;
    this.cutMono(c);
    const prog = bank.programs[this.ch[c].program];
    if (!prog) return;
    if (this.kcet && c < CHANNELS) return this.kcetNote(this.kcet, c, prog, bank, note, vel);
    this.restartLfos(c);
    for (const t of prog.tones)
      if (!(note < t.min || note > t.max)) this.keyTone(c, t, prog, bank, note, vel);
  }

  private editTone(c: number, a: number, val: number): void {
    if (a === 23) this.kcet?.slideFrom(c, val);
    else this.kcet?.tones.edit(this.bank?.programs[this.ch[c].program], a, val);
  }

  /** KCET's note on: a mono channel stays on its voice, without a new key on if that is held. */
  private kcetNote(k: Kcet, c: number, prog: Program, bank: Bank, note: number, vel: number): void {
    for (const t of k.tones.tones(prog)) {
      if (note < t.min || note > t.max) continue;
      if (k.chans[c].centre) this.ch[c].bend = 0;
      const own = this.spu.voices[k.monoVoice(c)];
      if (own && k.held(own.index)) {
        Object.assign(own, {note, vel, tone: t, prog});
        own.env.setAdsr(t.adsr1, t.adsr2);
        this.ch[c].slurs++;
        k.noteOn(own.index, c, note);
        this.apply(own);
        continue;
      }
      own?.kill();
      this.keyTone(c, t, prog, bank, note, vel, own);
    }
  }

  /** Starts a voice on one tone of the channel's program, if the bank has its sample. */
  private keyTone(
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
    const [a1, a2] = overrideAdsr(t.adsr1, t.adsr2, this.ch[c].adsr);
    v.keyOn(bank.vb, start + Math.min(t.skip ?? 0, bank.vagSizes[t.vag] - 16), a1, a2);
    if (t.loop !== undefined) v.repeat = t.loop;
    v.ch = c;
    v.note = note;
    v.vel = vel;
    v.tone = t;
    v.prog = prog;
    v.vag = t.vag;
    v.bankGain = bank.mvol / 127;
    const wave = t.lfo === undefined ? undefined : bank.lfo?.[t.lfo];
    if (wave && this.ch[c].mod) this.startLfo(v, wave, this.ch[c]);
    v.keyed = true;
    v.sustained = false;
    v.slurred = false;
    v.startedAt = ++this.clock;
    v.glide = v.glideAcc = v.glideLeft = 0;
    v.latch = {...this.ch[c]};
    this.kcet?.noteOn(v.index, c, note);
    this.apply(v);
  }

  noteOff(c: number, note: number): void {
    const {sustain, slur} = this.ch[c];
    if (!sustain) this.kcet?.noteOff(c, note);
    for (const v of this.spu.voices) {
      if (!v.on || !v.keyed || v.ch !== c || v.note !== note) continue;
      if (slur) v.slurred = true;
      else if (sustain) v.sustained = true;
      else v.keyOff();
    }
  }

  /**
   * Moves the voices the last note-off left sounding to the new note; false when a fresh key on is
   * needed.
   */
  private slurTo(c: number, note: number, vel: number): boolean {
    this.ch[c].slur = false;
    const held = this.spu.voices.filter((v) => v.on && v.keyed && v.ch === c && v.slurred);
    for (const v of held) v.slurred = false;
    if (held.length === 0 || held.some((v) => !v.tone || note < v.tone.min || note > v.tone.max)) {
      for (const v of held) v.keyOff();
      return false;
    }
    this.ch[c].slurs++;
    this.restartLfos(c);
    for (const v of held) {
      v.note = note;
      v.vel = vel;
      v.glide = v.glideAcc = v.glideLeft = 0;
      this.apply(v);
    }
    return true;
  }

  /**
   * Slides the channel's held note from the pitch it has to its note + the keys so far, in 16.16
   * steps per song tick.
   */
  private glideTo(c: number, key: number, len: number): void {
    for (const v of this.spu.voices) {
      if (!v.on || !v.keyed || v.ch !== c || !v.tone) continue;
      const s = this.semis(v, v.tone);
      const from = register(s) * 65536 + v.glideAcc;
      v.glide += key;
      v.glideStep = Math.trunc((register(s + v.glide) * 65536 - from) / len);
      v.glideLeft = len;
    }
  }

  private restartLfos(c: number): void {
    const l = this.ch[c].lfo;
    for (const x of l) restartLfo(x);
    l[LFO_VIB].value = l[LFO_TREM].value = 0;
    // FFT's LFOs step in the tick of the key on too
    for (const x of l) if (x.wave.fine === "tick") lfoSongTick(x);
  }

  /** The driver's voice restarts even when the new note's instrument is empty. */
  private cutMono(c: number): void {
    if (!this.mono || c >= CHANNELS) return;
    for (const v of this.spu.voices) if (v.ch === c) v.kill();
  }

  /**
   * Sets the release rate, or without one makes rates of 8 and slower 7 (the envelope has them
   * times 4).
   */
  private cutRelease(c: number, rate: number): void {
    for (const v of this.spu.voices)
      if (v.on && v.ch === c && (rate || v.env.releaseRate >= 8 << 2))
        v.env.releaseRate = (rate || 7) << 2;
  }

  releaseChannel(c: number): void {
    for (const v of this.spu.voices) if (v.on && v.ch === c) v.keyOff();
  }

  releaseSong(): void {
    for (const v of this.spu.voices) if (v.on && v.ch !== AUDITION) v.keyOff();
  }

  control(c: number, n: number, val: number): void {
    const s = this.ch[c];
    if (this.kcet?.control(c, n, val)) this.refresh(c);
    switch (n) {
      case 1:
        this.setModDepth(c, val);
        return;
      case 2:
        this.setModRate(c, val);
        return;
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
        if (this.linear) s.rev = val >= 64;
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

  /** CC1: the new depth reaches sounding notes, starting the LFO of those without one. */
  private setModDepth(c: number, val: number): void {
    const s = this.ch[c];
    s.mod = val;
    for (const v of this.spu.voices) {
      const wave =
        v.on && v.ch === c && v.tone?.lfo !== undefined ? this.bank?.lfo?.[v.tone.lfo] : undefined;
      if (!wave) continue;
      if (!v.lfoWave) this.startLfo(v, wave, s);
      v.lfoDepth = val;
    }
  }

  private setModRate(c: number, val: number): void {
    const s = this.ch[c];
    s.lfoRate = Math.floor(240 / (60 - Math.floor((val * 58) / 127)));
    for (const v of this.spu.voices) if (v.on && v.ch === c) v.lfoRate = s.lfoRate;
  }

  private setSustain(c: number, down: boolean): void {
    this.ch[c].sustain = down;
    if (down) return;
    for (const v of this.spu.voices) if (v.on && v.ch === c && v.sustained) v.keyOff();
  }

  refresh(c = -1): void {
    for (const v of this.spu.voices) if (v.on && (c < 0 || v.ch === c)) this.apply(v);
  }

  /** Gives a channel's sounding notes its present volume and pan. */
  private latch(c: number): void {
    for (const v of this.spu.voices) if (v.on && v.ch === c) v.latch = {...this.ch[c]};
    this.refresh(c);
  }

  /** Recomputes volume, pan, pitch and reverb send for a sounding voice. */
  apply(v: Voice): void {
    const t = v.tone;
    const p = v.prog;
    if (!t || !p) return;
    const c = this.ch[v.ch];
    const mix = this.latched ? v.latch : c;
    const muted = v.ch < CHANNELS && (this.mute >>> v.ch) & 1;
    const lin = muted
      ? 0
      : (v.vel / 127)
        * (t.vol / 127)
        * (p.mvol / 127)
        * (clamp(mix.vol + volumeSwing(c.lfo[LFO_TREM]), 0, 128) / 127)
        * (mix.expr / 127)
        * v.bankGain;
    const g = (this.linear ? lin : lin * lin) * this.gain * tremolo(c.lfo[LFO_TREM]);
    const pan = clamp(c.pan + panSwing(c.lfo[LFO_PAN]) + (t.pan - 64) + (p.mpan - 64), 0, 127);
    const [l, r] = this.sides(mix.pan, t.pan, pan);
    const boost = this.panLevel?.[Math.round(pan)] ?? 1;
    if (this.kcet && !muted) {
      const [a, b] = this.kcet.volume(v.index, v.ch, lin * l, lin * r);
      v.volL = a * this.gain;
      v.volR = b * this.gain;
    } else {
      v.volL = g * boost * l;
      v.volR = g * boost * r;
    }
    v.pitch = clamp(
      vibrato(
        c.lfo[LFO_VIB],
        register(this.semis(v, t) + fineSemis(c.lfo[LFO_VIB]) + fineSemis(c.lfo[LFO_RDM])),
      ) + Math.floor(v.glideAcc / 65536),
      0,
      0x3fff,
    );
    v.reverb =
      this.reverbMode === "all" || (this.reverbMode === "tone" && (c.rev ?? (t.mode & 4) !== 0));
  }

  /** Left and right levels: for a `latched` song from the channel's and tone's pans, else their sum. */
  private sides(chan: number, tone: number, pan: number): [left: number, right: number] {
    if (this.latched) return squarePan(chan, tone);
    const s = this.panSides;
    if (s) return [s[0][Math.round(pan)], s[1][Math.round(pan)]];
    return [pan <= 64 ? 1 : (127 - pan) / 63, pan >= 64 ? 1 : pan / 64];
  }

  /** Semitones above the tone's root, bends included: the pitch before LFOs and slides. */
  private semis(v: Voice, t: NonNullable<Voice["tone"]>): number {
    const c = this.ch[v.ch];
    const bend = c.bend >= 0 ? (c.bend / 8192) * t.pbmax : (c.bend / 8192) * t.pbmin;
    const own = this.kcet?.semis(v.index, v.ch) ?? 0;
    return v.note - t.center + t.shift / 128 + bend + v.lfoSemis + own;
  }

  private startLfo(v: Voice, wave: Uint8Array, c: Channel): void {
    v.lfoWave = wave;
    v.lfoPhase = 0;
    v.lfoRate = c.lfoRate;
    v.lfoDepth = c.mod;
    v.lfoSemis = 0;
  }

  /**
   * One driver LFO tick (60 Hz, or the song's driverHz). SSS: the phase wraps at 240 to half a
   * step; the wave swings ±depth/2 around 0x80.
   */
  lfoTick(): void {
    if (this.kcet) {
      this.kcet.tick();
      this.refresh();
    }
    for (let c = 0; c < CHANNELS; c++) {
      if (this.ch[c].lfo.map(lfoTick).some(Boolean)) this.refresh(c);
    }
    for (const v of this.spu.voices) {
      const w = v.lfoWave;
      if (!v.on || !w) continue;
      v.lfoPhase += v.lfoRate;
      if (v.lfoPhase >= 240) v.lfoPhase = v.lfoRate >> 1;
      const d = v.lfoDepth;
      const semis = ((Math.floor((w[v.lfoPhase >> 2] * d) / 255) - ((d + 1) >> 1)) >> 2) / 16;
      if (semis === v.lfoSemis) continue;
      v.lfoSemis = semis;
      this.apply(v);
    }
  }

  /** One song tick: driver LFO delays, depth slides and pitch slides. */
  songTick(): void {
    for (let c = 0; c < CHANNELS; c++) {
      if (this.ch[c].lfo.map(lfoSongTick).some(Boolean)) this.refresh(c);
    }
    for (const v of this.spu.voices) {
      if (!v.on || !v.glideLeft) continue;
      v.glideLeft--;
      v.glideAcc += v.glideStep;
      this.apply(v);
    }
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
