// Prints the first events of track N of an hMPK song with the corrected lengths. Usage: bun trk.ts FILE HEXOFF N [COUNT]
const d = new Uint8Array(await Bun.file(process.argv[2]).arrayBuffer());
const be32 = (p: number) => ((d[p] << 24) | (d[p + 1] << 16) | (d[p + 2] << 8) | d[p + 3]) >>> 0;
let p = parseInt(process.argv[3], 16) + 0x800;
const base = p;
while (be32(p) !== 0x4d546864) p += 0x800;
p += 14;
for (let t = 0; t < +process.argv[4]; t++) p += 8 + be32(p + 4);
const end = p + 8 + be32(p + 4);
p += 8;
const hx = (a: number, b: number) =>
  [...d.subarray(a, b)].map((x) => x.toString(16).padStart(2, "0")).join(" ");
const vl = () => {
  let v = 0,
    x;
  do {
    x = d[p++];
    v = (v << 7) | (x & 0x7f);
  } while (x & 0x80);
  return v;
};
let rs = 0,
  tick = 0;
const out: string[] = [];
for (let k = 0; k < +(process.argv[5] ?? 50) && p < end; k++) {
  const at = p;
  tick += vl();
  let s = d[p];
  if (s >= 0x80) {
    p++;
    if (s < 0xf0) rs = s;
  } else s = rs;
  const hi = s & 0xf0;
  if (s === 0xff) {
    p++;
    const n = vl();
    p += n;
  } else if (s === 0xf5) p += 2;
  else if (s === 0xf6) {
  } else p += hi === 0x80 || hi === 0xc0 || hi === 0xd0 ? 1 : 2;
  out.push((at - base).toString(16) + " t" + tick + " " + hx(at, p));
}
console.log(out.join("\n"), "\nend", (end - base).toString(16));
