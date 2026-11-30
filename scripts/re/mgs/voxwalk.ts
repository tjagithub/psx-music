// Walks MGS stream chunks ([type u8][size u24], size includes the header) through a file: bun voxwalk.ts BIN LBA SECTORS
const b = Bun.file(process.argv[2]),
  RAW = 2352,
  lba0 = +process.argv[3],
  n = +process.argv[4];
const raw = new Uint8Array(await b.slice(lba0 * RAW, (lba0 + n) * RAW).arrayBuffer());
const d = new Uint8Array(n * 2048);
for (let s = 0; s < n; s++) d.set(raw.subarray(s * RAW + 24, s * RAW + 24 + 2048), s * 2048);
const hex = (a: Uint8Array) => [...a].map((x) => x.toString(16).padStart(2, "0")).join(" ");
let p = 0,
  clips = 0,
  lines = 0,
  runT = -1,
  runN = 0,
  runB = 0;
const flush = () => {
  if (runN && lines < 400) {
    console.log("   type", runT.toString(16), "x" + runN, "bytes", runB);
    lines++;
  }
  runN = runB = 0;
};
while (p < d.length - 4) {
  const t = d[p],
    size = d[p + 1] | (d[p + 2] << 8) | (d[p + 3] << 16);
  if (t === 0x10) {
    flush();
    clips++;
    if (lines < 400) {
      console.log("@" + p, "sector", p >> 11, "CLIP", hex(d.subarray(p, p + 8)));
      lines++;
    }
  } else if (t !== 1) {
    flush();
    if (lines < 400) {
      console.log(
        "@" + p,
        "type",
        t.toString(16),
        "size",
        size,
        hex(d.subarray(p, p + Math.min(size, 24))),
      );
      lines++;
    }
  }
  if (t === 1) {
    if (runT !== 1) flush();
    runT = 1;
    runN++;
    runB += size - 4;
  }
  if (size < 4 || size > 0x100000) {
    flush();
    // Unknown: skip to the next sector holding a 0x10 chunk.
    let q = ((p >> 11) + 1) << 11;
    while (q < d.length && d[q] !== 0x10) q += 2048;
    if (lines < 400) {
      console.log("@" + p, "BAD", hex(d.subarray(p, p + 16)), "-> sector", q >> 11);
      lines++;
    }
    p = q;
    continue;
  }
  p += size;
}
flush();
console.log("clips", clips);
