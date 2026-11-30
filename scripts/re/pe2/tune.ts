// For hMPK melodic tones: decodes the sample, estimates its pitch at 44.1 kHz, and compares it with tone bytes 4/5. Usage: bun tune.ts FILE [BANKS]
import {decodeBlock} from "/Volumes/dock/projects/psx-music/src/spu/adpcm";
const d = new Uint8Array(await Bun.file(process.argv[2]).arrayBuffer());
const u32 = (p: number) => (d[p] | (d[p + 1] << 8) | (d[p + 2] << 16) | (d[p + 3] << 24)) >>> 0;
const u16 = (p: number) => d[p] | (d[p + 1] << 8);
function decode(body: number, off: number, max = 44100): Float32Array {
  const out: number[] = [];
  const buf = new Int16Array(28);
  const hist = new Int32Array(2);
  for (let p = body + off; out.length < max; p += 16) {
    const f = decodeBlock(d, p, buf, hist);
    out.push(...buf);
    if (f & 1) break;
  }
  return Float32Array.from(out);
}
function pitch(x: Float32Array): number {
  const n = Math.min(x.length, 8192);
  if (n < 600) return NaN;
  const s = Math.floor(n / 4);
  let best = 0,
    bl = 0;
  const r0 = (l: number) => {
    let a = 0;
    for (let i = s; i < n - l; i++) a += x[i] * x[i + l];
    return a;
  };
  const e = r0(0);
  for (let l = 20; l < 2000 && l < n - s - 10; l++) {
    const r = r0(l);
    if (r > best) {
      best = r;
      bl = l;
    }
  }
  if (best < 0.3 * e) return NaN;
  return 69 + 12 * Math.log2(44100 / bl / 440);
}
let banks = 0;
for (let i = 0; i + 16 < d.length && banks < +(process.argv[3] ?? 3); i += 2048) {
  if (u32(i) !== 0x4b504d68) continue;
  banks++;
  const np = d[i + 7];
  const midi = u16(i + 14);
  const body = i + 0x800 + ((midi + 2047) & ~2047);
  let t = i + 20 + 4 * np;
  for (let k = 0; k < np; k++)
    for (let j = 0; j < d[i + 20 + 4 * k]; j++, t += 20) {
      const x = decode(body, u32(t + 16));
      const est = pitch(x);
      console.log(
        "bank",
        i.toString(16),
        "p",
        k,
        "keys",
        d[t + 8],
        d[t + 9],
        "b4",
        d[t + 4],
        "b5",
        d[t + 5],
        "b0",
        d[t],
        "b1",
        d[t + 1],
        "b3",
        d[t + 3],
        "b10",
        d[t + 10],
        d[t + 11],
        "est",
        est.toFixed(2),
        "diff b4-est",
        (d[t + 4] - est).toFixed(2),
      );
    }
}
