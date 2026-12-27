import type {Tone} from "@psx/formats/vab";
import type {Voice} from "@psx/spu/voice";
import {perChannel} from "../channel";
import {SoundDriver, perVoice} from "../driver";
import {POINTS, shapes} from "../rack-wave";
import type {Bank, RackLfo} from "../types";

/** A voice's vibrato: phase 0..239, step per 60 Hz tick, depth and current offset. */
interface Vibrato {
  wave: Uint8Array | null;
  phase: number;
  rate: number;
  depth: number;
  semis: number;
}

/** Depth (CC 1) and LFO step per tick (CC 2; 16 in every SSsq channel entry). */
const freshMod = () => ({depth: 0, rate: 16});
const freshVibrato = (): Vibrato => ({wave: null, phase: 0, rate: 0, depth: 0, semis: 0});

/** The swing of a wave value in semitones: ±depth/2 around 0x80. */
const swing = (value: number, d: number): number =>
  ((Math.floor((value * d) / 255) - ((d + 1) >> 1)) >> 2) / 16;

/** Sony's SSsq driver: the tone picks one of the bank's vibrato waves. */
export class SssDriver extends SoundDriver {
  private mods = perChannel(freshMod);
  private readonly vibratos = perVoice(freshVibrato);

  override reset(): void {
    this.mods = perChannel(freshMod);
  }

  override control(c: number, n: number, val: number): void {
    if (n === 1) this.setDepth(c, val);
    else if (n === 2) this.setRate(c, val);
  }

  /** The new depth reaches sounding notes, starting the LFO of those without one. */
  private setDepth(c: number, val: number): void {
    this.mods[c].depth = val;
    for (const v of this.desk.spu.voices) {
      const wave = v.on && v.ch === c && this.waveOf(v, this.desk.bank);
      if (!wave) continue;
      const l = this.vibratos[v.index];
      if (!l.wave) this.start(v, wave);
      l.depth = val;
    }
  }

  private setRate(c: number, val: number): void {
    const rate = Math.floor(240 / (60 - Math.floor((val * 58) / 127)));
    this.mods[c].rate = rate;
    for (const v of this.desk.spu.voices)
      if (v.on && v.ch === c) this.vibratos[v.index].rate = rate;
  }

  private waveOf(v: Voice, bank: Bank | null): Uint8Array | undefined {
    return v.tone?.lfo === undefined ? undefined : bank?.lfo?.[v.tone.lfo];
  }

  private start(v: Voice, wave: Uint8Array): void {
    Object.assign(this.vibratos[v.index], {...freshVibrato(), ...this.mods[v.ch], wave});
  }

  override started(v: Voice, bank: Bank): void {
    Object.assign(this.vibratos[v.index], {wave: null, semis: 0});
    const wave = this.waveOf(v, bank);
    if (wave && this.mods[v.ch].depth) this.start(v, wave);
  }

  override semis(v: Voice, t: Tone): number {
    return super.semis(v, t) + this.vibratos[v.index].semis;
  }

  /** The phase wraps at 240 to half a step. */
  override tick(): void {
    for (const v of this.desk.spu.voices) {
      const l = this.vibratos[v.index];
      if (!v.on || !l.wave) continue;
      l.phase += l.rate;
      if (l.phase >= 240) l.phase = l.rate >> 1;
      const semis = swing(l.wave[l.phase >> 2], l.depth);
      if (semis === l.semis) continue;
      l.semis = semis;
      this.desk.apply(v);
    }
  }

  override lfos(ch: number, voices: Voice[]): RackLfo[] {
    const l = voices.map((v) => this.vibratos[v.index]).find((x) => x.wave && x.depth);
    if (!l?.wave) return [];
    const {wave, peak} = vibratoShape(l.wave);
    const [phase, period] = [l.phase / 240, 240 / Math.max(1, l.rate)];
    return [
      {kind: "vib", ch, wave, phase, period, depth: 100 * swing(peak, l.depth), waiting: false},
    ];
  }
}

/** The 64-byte wave, centred on 0x80, over the 60 bytes that 240 phase steps read. */
function vibratoShape(w: Uint8Array) {
  let s = shapes.get(w);
  if (!s) {
    const wave = Float32Array.from(
      {length: POINTS},
      (_, k) => (w[Math.floor((k * 60) / POINTS)] - 128) / 128,
    );
    s = {wave, peak: Math.max(...w.subarray(0, 60)), len: 60};
    shapes.set(w, s);
  }
  return s;
}
