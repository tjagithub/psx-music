import {Resampler} from "./resample";
import {Reverb} from "./reverb";
import {Voice} from "./voice";

export const RATE = 44100;
export const VOICES = 24;
export const SCOPE = 512;

const clip = (x: number): number => (x > 1 ? 1 : x < -1 ? -1 : x);

/** 24-voice mixer with reverb send and per-voice oscilloscope capture. */
export class Spu {
  readonly voices = Array.from({length: VOICES}, (_, i) => new Voice(i));
  readonly reverb = new Reverb();
  readonly scope = new Float32Array(VOICES * SCOPE);
  scopePos = 0;
  peakL = 0;
  peakR = 0;
  /** Player samples per hardware sample. */
  private step = 1;
  private resampler: Resampler | null = null;
  private mixL = 0;
  private mixR = 0;

  constructor() {
    this.reverb.setPreset(3);
  }

  /** Sets the hardware's own rate: the PS1's is RATE, the PS2's 48000. */
  setClock(hz: number): void {
    this.step = RATE / hz;
    this.resampler = hz === RATE ? null : new Resampler(hz, RATE);
  }

  /** Runs the hardware for one of its samples, into mixL and mixR. */
  private tick(): void {
    const vs = this.voices;
    const scope = this.scope;
    const rv = this.reverb;
    let dl = 0;
    let dr = 0;
    let rl = 0;
    let rr = 0;
    const sp = this.scopePos;
    for (let k = 0; k < VOICES; k++) {
      const v = vs[k];
      if (!v.on) {
        scope[k * SCOPE + sp] = 0;
        continue;
      }
      const s = v.tick(this.step);
      scope[k * SCOPE + sp] = s / 32768;
      const l = s * v.volL;
      const r = s * v.volR;
      dl += l;
      dr += r;
      if (v.reverb) {
        rl += l;
        rr += r;
      }
    }
    this.scopePos = (sp + 1) & (SCOPE - 1);
    rv.process(rl, rr);
    this.mixL = dl + rv.outL;
    this.mixR = dr + rv.outR;
  }

  /** One sample at RATE, into mixL and mixR. */
  private sample(): void {
    const rs = this.resampler;
    if (!rs) return this.tick();
    for (let n = rs.need(); n > 0; n--) {
      this.tick();
      rs.push(this.mixL, this.mixR);
    }
    rs.pull();
    this.mixL = rs.outL;
    this.mixR = rs.outR;
  }

  render(L: Float32Array, R: Float32Array, off: number, n: number, gain: number): void {
    const g = gain / 32768;
    let pl = this.peakL;
    let pr = this.peakR;
    for (let i = 0; i < n; i++) {
      this.sample();
      const ol = clip(this.mixL * g);
      const or = clip(this.mixR * g);
      L[off + i] = ol;
      R[off + i] = or;
      const al = Math.abs(ol);
      const ar = Math.abs(or);
      if (al > pl) pl = al;
      if (ar > pr) pr = ar;
    }
    this.peakL = pl;
    this.peakR = pr;
  }

  /** Per-voice scope buffers, oldest sample first. */
  scopes(): Float32Array {
    const out = new Float32Array(VOICES * SCOPE);
    const p = this.scopePos;
    for (let k = 0; k < VOICES; k++) {
      const src = this.scope.subarray(k * SCOPE, (k + 1) * SCOPE);
      out.set(src.subarray(p), k * SCOPE);
      out.set(src.subarray(0, p), k * SCOPE + SCOPE - p);
    }
    return out;
  }
}
