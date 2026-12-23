// Counts code shared by raw MIPS images: runs of N instructions equal once addresses are masked out.
// Usage: bun shared-code.ts RANGE-FILE OTHER... (RANGE-FILE may be FILE:HEXSTART:HEXEND, in file offsets)
const N = 16;
const mask = (w: number): number => {
  const op = w >>> 26;
  if (op === 2 || op === 3) return w & 0xfc000000;
  // keep registers of loads, stores and immediates, drop the 16-bit value
  return op ? w & 0xffff0000 : w;
};
async function words(arg: string): Promise<Int32Array> {
  const [path, a = "0", b] = arg.split(":");
  const d = (await Bun.file(path).bytes()).slice(parseInt(a, 16), b ? parseInt(b, 16) : undefined);
  return new Int32Array(d.buffer, 0, d.length >> 2).map(mask);
}
/** Window hashes; windows with little variety (padding, tables) are left out. */
function windows(w: Int32Array): Map<string, number> {
  const out = new Map<string, number>();
  for (let i = 0; i + N <= w.length; i++) {
    const s = w.subarray(i, i + N);
    if (new Set(s).size >= 9) out.set(s.join(), i);
  }
  return out;
}
const [first, ...rest] = process.argv.slice(2);
const a = await words(first);
const mine = windows(a);
const heads = new Set([...mine.values()].map((i) => a[i]));
for (const f of rest) {
  const w = await words(f);
  const hit = new Uint8Array(a.length);
  let at = -1;
  // only windows that start like one of ours are worth joining: archives run to 100 MB
  for (let i = 0; i + N <= w.length; i++) {
    if (!heads.has(w[i])) continue;
    const k = mine.get(w.subarray(i, i + N).join());
    if (k === undefined) continue;
    if (at < 0) at = i * 4;
    hit.fill(1, k, k + N);
  }
  const n = hit.reduce((x, y) => x + y, 0);
  const share = ((100 * n) / a.length).toFixed(1);
  console.log(
    f,
    "shared",
    n,
    "of",
    a.length,
    "instructions,",
    share + "%",
    at < 0 ? "" : "first at 0x" + at.toString(16),
  );
}
