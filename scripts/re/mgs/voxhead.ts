// Hex of a file's first sectors and an SPU-ADPCM likelihood per sector: bun voxhead.ts BIN LBA N
const b = Bun.file(process.argv[2]),
  RAW = 2352,
  lba0 = +process.argv[3],
  n = +process.argv[4];
const d = new Uint8Array(await b.slice(lba0 * RAW, (lba0 + n) * RAW).arrayBuffer());
const hex = (a: Uint8Array) => [...a].map((x) => x.toString(16).padStart(2, "0")).join(" ");
for (let s = 0; s < Math.min(n, 6); s++) {
  const o = s * RAW;
  console.log("sector", lba0 + s, "sub", hex(d.subarray(o + 16, o + 20)));
  for (let r = 0; r < 8; r++)
    console.log("  ", hex(d.subarray(o + 24 + r * 32, o + 24 + r * 32 + 32)));
}
// SPU-ADPCM frames: byte0 shift<=12 and filter<=4, byte1 flags in 0..7
let line = "";
for (let s = 0; s < n; s++) {
  const o = s * RAW + 24;
  let ok = 0;
  for (let f = 0; f < 128; f++) {
    const a = d[o + f * 16],
      fl = d[o + f * 16 + 1];
    if ((a & 15) <= 12 && a >> 4 <= 4 && fl <= 7) ok++;
  }
  line += ok > 120 ? "A" : ok > 80 ? "a" : ".";
}
console.log(line);
