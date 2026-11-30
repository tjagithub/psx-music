// Dumps STR structure of a file on a bin: video frame headers (frame number resets) and audio gaps: bun strhead.ts BIN LBA N
const b = Bun.file(process.argv[2]),
  RAW = 2352,
  lba0 = +process.argv[3],
  n = +process.argv[4];
const d = new Uint8Array(await b.slice(lba0 * RAW, (lba0 + n) * RAW).arrayBuffer());
const hex = (o: number, k: number) =>
  [...d.subarray(o, o + k)].map((x) => x.toString(16).padStart(2, "0")).join(" ");
console.log("sector0 sub", hex(16, 8), "data", hex(24, 64));
console.log("sector1 sub", hex(RAW + 16, 8), "data", hex(RAW + 24, 64));
let lastFrame = -1,
  lastAudio = -1,
  kinds = new Map<string, number>();
for (let s = 0; s < n; s++) {
  const o = s * RAW,
    sm = d[o + 18];
  const isA = d[o + 15] === 2 && (sm & 0x24) === 0x24;
  if (isA) {
    if (lastAudio >= 0 && s - lastAudio > 16)
      console.log("audio gap", lba0 + lastAudio, "->", lba0 + s, s - lastAudio);
    lastAudio = s;
    continue;
  }
  const magic = d[o + 24] | (d[o + 25] << 8),
    typ = d[o + 26] | (d[o + 27] << 8);
  const k = magic.toString(16) + "/" + typ.toString(16);
  kinds.set(k, (kinds.get(k) ?? 0) + 1);
  if (magic === 0x0160) {
    const sec = d[o + 28] | (d[o + 29] << 8),
      frame = d[o + 32] | (d[o + 33] << 8) | (d[o + 34] << 16);
    if (sec === 0 && (frame < lastFrame || lastFrame < 0))
      console.log(
        "frame restart at",
        lba0 + s,
        "frame",
        frame,
        "after",
        lastFrame,
        "size",
        d[o + 40] | (d[o + 41] << 8),
        "x",
        d[o + 42] | (d[o + 43] << 8),
      );
    if (sec === 0) lastFrame = frame;
  }
}
console.log("kinds", JSON.stringify([...kinds]));
