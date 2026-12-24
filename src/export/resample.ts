const HALF = 24;
const PHASES = 512;
const sinc = (x: number) => (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x));
const blackman = (u: number) =>
  Math.abs(u) >= 1 ? 0 : 0.42 + 0.5 * Math.cos(Math.PI * u) + 0.08 * Math.cos(2 * Math.PI * u);

/**
 * Band-limited resampling: a Blackman-windowed sinc with 24 zero crossings a side, cut off just
 * below the lower Nyquist.
 */
export function resample(x: Float32Array, from: number, to: number): Float32Array {
  if (from === to || x.length === 0) return x;
  const ratio = to / from;
  const cutoff = Math.min(1, ratio) * 0.96;
  const width = Math.ceil(HALF / cutoff);
  const taps = 2 * width;
  // Row p holds the kernel for a fractional position p / PHASES, at taps k = 1 - width .. width.
  const table = new Float32Array((PHASES + 1) * taps);
  for (let p = 0; p <= PHASES; p++)
    for (let j = 0; j < taps; j++) {
      const t = j + 1 - width - p / PHASES;
      table[p * taps + j] = cutoff * sinc(cutoff * t) * blackman(t / (width + 1));
    }
  const out = new Float32Array(Math.floor(x.length * ratio));
  const last = x.length - 1;
  for (let i = 0; i < out.length; i++) {
    const pos = i / ratio;
    const base = Math.floor(pos);
    const f = (pos - base) * PHASES;
    const p = Math.floor(f);
    const a = f - p;
    const r0 = p * taps;
    const r1 = r0 + taps;
    let s = 0;
    for (let j = 0; j < taps; j++) {
      const k = base + j + 1 - width;
      if (k < 0 || k > last) continue;
      s += x[k] * (table[r0 + j] + a * (table[r1 + j] - table[r0 + j]));
    }
    out[i] = s;
  }
  return out;
}
