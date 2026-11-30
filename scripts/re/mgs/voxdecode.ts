import {decodeBlock} from "../../../src/spu/adpcm";
// Decodes the MGS stream clip starting at sector S of a file: bun voxdecode.ts BIN LBA SECTORS S OUTBASE
const b = Bun.file(process.argv[2]),
  RAW = 2352,
  lba0 = +process.argv[3],
  n = +process.argv[4],
  s0 = +process.argv[5],
  outBase = process.argv[6];
const raw = new Uint8Array(await b.slice(lba0 * RAW, (lba0 + n) * RAW).arrayBuffer());
const d = new Uint8Array(n * 2048);
for (let s = 0; s < n; s++) d.set(raw.subarray(s * RAW + 24, s * RAW + 24 + 2048), s * 2048);
const parts: Uint8Array[] = [];
let p = s0 * 2048,
  hdr: number[] = [];
while (p < d.length) {
  const t = d[p],
    size = d[p + 1] | (d[p + 2] << 8) | (d[p + 3] << 16);
  if (t === 0xf0 || size < 4) break;
  if (t === 2 && !hdr.length) hdr = [...d.subarray(p, p + size)];
  if (t === 1) parts.push(d.subarray(p + 4, p + size));
  p += size;
}
const flagHist = new Map<string, number>();
const first = parts[2] ?? parts[0];
for (let o = 0; o < first.length; o += 16) {
  const k =
    "f"
    + first[o + 1]
    + (o % 4096 === 4096 - 16 ? "@halfend" : o === 0 || o === 4096 ? "@halfstart" : "");
  flagHist.set(k, (flagHist.get(k) ?? 0) + 1);
}
const dec = (bufs: Uint8Array[]) => {
  const h = new Int32Array(2),
    out: number[] = [],
    blk = new Int16Array(28);
  for (const u of bufs)
    for (let o = 0; o + 16 <= u.length; o += 16) {
      decodeBlock(u, o, blk, h);
      for (const v of blk) out.push(v);
    }
  return Int16Array.from(out);
};
const mono = dec(parts);
const L = dec(parts.map((u) => u.subarray(0, u.length >> 1))),
  R = dec(parts.map((u) => u.subarray(u.length >> 1)));
const corr = (a: Int16Array, c: Int16Array) => {
  let ab = 0,
    aa = 0,
    cc = 0;
  for (let i = 0; i < Math.min(a.length, c.length); i++) {
    ab += a[i] * c[i];
    aa += a[i] * a[i];
    cc += c[i] * c[i];
  }
  return ab / Math.sqrt(aa * cc || 1);
};
const rough = (a: Int16Array) => {
  let df = 0,
    ab = 0;
  for (let i = 1; i < a.length; i++) {
    df += Math.abs(a[i] - a[i - 1]);
    ab += Math.abs(a[i]);
  }
  return df / (ab || 1);
};
const wav = (pcm: Int16Array, ch: number, rate: number) => {
  const h = new DataView(new ArrayBuffer(44)),
    w = (o: number, t: string) => [...t].forEach((c, i) => h.setUint8(o + i, c.charCodeAt(0)));
  w(0, "RIFF");
  h.setUint32(4, 36 + pcm.byteLength, true);
  w(8, "WAVEfmt ");
  h.setUint32(16, 16, true);
  h.setUint16(20, 1, true);
  h.setUint16(22, ch, true);
  h.setUint32(24, rate, true);
  h.setUint32(28, rate * 2 * ch, true);
  h.setUint16(32, 2 * ch, true);
  h.setUint16(34, 16, true);
  w(36, "data");
  h.setUint32(40, pcm.byteLength, true);
  return new Blob([h.buffer, pcm.buffer]);
};
await Bun.write(outBase + "-mono.wav", wav(mono, 1, 22050));
const st = new Int16Array(2 * Math.min(L.length, R.length));
for (let i = 0; i < st.length / 2; i++) {
  st[2 * i] = L[i];
  st[2 * i + 1] = R[i];
}
await Bun.write(outBase + "-split.wav", wav(st, 2, 22050));
let peak = 0;
for (const v of mono) peak = Math.max(peak, Math.abs(v));
console.log(
  JSON.stringify({
    hdr: hdr.map((x) => x.toString(16).padStart(2, "0")).join(" "),
    parts: parts.length,
    sizes: [...new Set(parts.map((u) => u.length))].slice(0, 5),
    flags: [...flagHist],
    monoSec22k: (mono.length / 22050).toFixed(1),
    corrLR: corr(L, R).toFixed(3),
    roughMono: rough(mono).toFixed(3),
    roughL: rough(L).toFixed(3),
    peak,
  }),
);
