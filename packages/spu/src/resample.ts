/** Taps per phase: flat to 20 kHz, and 80 dB down from 24 kHz. */
const TAPS = 64;
const BETA = 7.9;

/** Modified Bessel function of order 0, for the Kaiser window. */
function bessel(x: number): number {
  let sum = 1;
  for (let k = 1, term = 1; k < 30; k++) {
    term *= (x / (2 * k)) ** 2;
    sum += term;
  }
  return sum;
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/** Low-pass filters, one row of TAPS per fraction of an input sample; each row sums to 1. */
function filters(phases: number, cutoff: number): Float64Array {
  const out = new Float64Array(phases * TAPS);
  for (let p = 0; p < phases; p++) {
    let sum = 0;
    for (let k = 0; k < TAPS; k++) {
      const x = k - TAPS / 2 + p / phases;
      const w = x / (TAPS / 2);
      const t = Math.PI * cutoff * x;
      const h = (t ? Math.sin(t) / t : 1) * bessel(BETA * Math.sqrt(Math.max(0, 1 - w * w)));
      out[p * TAPS + k] = h;
      sum += h;
    }
    for (let k = 0; k < TAPS; k++) out[p * TAPS + k] /= sum;
  }
  return out;
}

/** Turns the SPU2's 48 kHz stereo into the player's rate, one sample at a time. */
export class Resampler {
  outL = 0;
  outR = 0;
  private readonly up: number;
  private readonly down: number;
  private readonly rows: Float64Array;
  private readonly l = new Float64Array(TAPS);
  private readonly r = new Float64Array(TAPS);
  private head = 0;
  private phase = 0;

  constructor(from: number, to: number) {
    const d = gcd(from, to);
    this.up = to / d;
    this.down = from / d;
    this.rows = filters(this.up, Math.min(1, to / from));
  }

  /** How many input samples to push before the next output. */
  need(): number {
    this.phase += this.down;
    const n = Math.floor(this.phase / this.up);
    this.phase -= n * this.up;
    return n;
  }

  push(l: number, r: number): void {
    this.head = (this.head + 1) % TAPS;
    this.l[this.head] = l;
    this.r[this.head] = r;
  }

  /** Leaves one output sample in outL and outR. */
  pull(): void {
    const row = this.phase * TAPS;
    let l = 0;
    let r = 0;
    for (let k = 0; k < TAPS; k++) {
      const at = (this.head - k + TAPS) % TAPS;
      l += this.rows[row + k] * this.l[at];
      r += this.rows[row + k] * this.r[at];
    }
    this.outL = l;
    this.outR = r;
  }
}
