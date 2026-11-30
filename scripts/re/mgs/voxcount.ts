// Counts MGS stream clips (type 2 audio headers) in a file and sums their lengths: bun voxcount.ts BIN LBA SECTORS
const b = Bun.file(process.argv[2]),
  RAW = 2352,
  lba0 = +process.argv[3],
  n = +process.argv[4];
let clips = 0,
  sec = 0,
  short = 0;
const kinds = new Map<string, number>();
for (let s = 0; s < n; s += 4096) {
  const raw = new Uint8Array(
    await b.slice((lba0 + s) * RAW, (lba0 + Math.min(n, s + 4096)) * RAW).arrayBuffer(),
  );
  for (let o = 0; o < raw.length; o += RAW) {
    // Clips start on a sector boundary with chunk 0x10, then usually a type 2 header within the first sector.
    const d = raw.subarray(o + 24, o + 24 + 2048);
    if (d[0] !== 0x10 || d[1] !== 8) continue;
    let p = 0;
    while (p < 2040 && d[p] !== 2) {
      const sz = d[p + 1] | (d[p + 2] << 8) | (d[p + 3] << 16);
      if (sz < 4) break;
      p += sz;
    }
    if (d[p] !== 2 || d[p + 1] !== 0x14) continue;
    const bytes = (d[p + 4] << 24) | (d[p + 5] << 16) | (d[p + 6] << 8) | d[p + 7],
      pitch = (d[p + 10] << 8) | d[p + 11],
      ch = d[p + 12];
    const t = ((bytes / ch / 16) * 28) / ((44100 * pitch) / 4096);
    clips++;
    sec += t;
    if (t < 10) short++;
    const k = "pitch " + pitch.toString(16) + " ch " + ch;
    kinds.set(k, (kinds.get(k) ?? 0) + 1);
  }
}
console.log(
  JSON.stringify({clips, under10s: short, hours: (sec / 3600).toFixed(2), kinds: [...kinds]}),
);
