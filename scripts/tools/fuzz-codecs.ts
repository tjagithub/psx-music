// Checks ECM reads against a plain decoder, then damages ECM files and FLAC blocks.
// Usage: bun scripts/tools/fuzz-codecs.ts [RUNS] [IMAGE.chd]
import {join} from "node:path";
import {flacDecodeStereo} from "@psx/disc/flac";
import {Chd, useHunkPool} from "@psx/scan/chd";
import {decodeHunk, FRAME, SECTOR} from "@psx/scan/chd-codecs";
import {indexEcm, readEcm} from "@psx/scan/ecm";

const [runs = "20000", image = join(import.meta.dir, "../../tests/data/tiny.chd")] =
  process.argv.slice(2);
const SLOW = 500;
/** Bytes stored per unit of each ECM record type. */
const STORED = [1, 2051, 2052, 2328];

let x = 1;
const below = (n: number): number => {
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  return (x >>> 0) % n;
};
const noise = (n: number) => Uint8Array.from({length: n}, () => below(256));

/** A record's head: its type and its count less one, in a byte and then groups of seven bits. */
function head(type: number, count: number): number[] {
  let n = count - 1;
  const out = [type | ((n & 31) << 2)];
  for (n = Math.floor(n / 32); n > 0; n = Math.floor(n / 128)) {
    out[out.length - 1] |= 0x80;
    out.push(n & 127);
  }
  return out;
}

function makeEcm(): Uint8Array {
  const parts: ArrayLike<number>[] = [[69, 67, 77, 0]];
  for (let n = 1 + below(8); n > 0; n--) {
    const type = below(4);
    const count = 1 + below(type ? 5 : 6000);
    parts.push(head(type, count), noise(count * STORED[type]));
  }
  parts.push(head(0, 2 ** 32));
  return Uint8Array.from(parts.flatMap((p) => Array.from(p)));
}

const problems = new Map<string, number>();
const note = (what: string) => problems.set(what, (problems.get(what) ?? 0) + 1);
/** Runs f and notes a slow end; a thrown error is a clean refusal. */
async function timed(what: string, f: () => unknown): Promise<void> {
  const from = performance.now();
  try {
    await f();
  } catch {
    // Damaged input may be refused.
  }
  if (performance.now() - from > SLOW) note(what + ": slow");
}

/** Every range must read the same as that part of the whole. */
async function sameReads(b: Blob): Promise<void> {
  const ix = await indexEcm(b);
  const parts: Uint8Array[] = [];
  for (const [r, count] of ix.count.entries()) {
    const unit = ((ix.out[r + 1] ?? ix.size) - ix.out[r]) / count;
    // One unit at a time, so no read crosses a unit.
    const step = ix.type[r] ? unit : count;
    for (let at = ix.out[r]; at < ix.out[r] + count * unit; at += step)
      parts.push(await readEcm(b, ix, at, step));
  }
  const whole = Buffer.concat(parts);
  if (whole.length !== ix.size) note("ECM: wrong size");
  for (let i = 0; i < 20; i++) {
    const off = below(ix.size);
    const len = 1 + below(12000);
    const got = await readEcm(b, ix, off, len);
    if (Buffer.compare(got, whole.subarray(off, off + len))) note("ECM: a range reads differently");
  }
}

const blocks: Uint8Array[] = [];
useHunkPool({
  decode(codec, src, size, crc) {
    if (codec === "cdfl") blocks.push(src.slice());
    return decodeHunk(codec, src, size, crc);
  },
});
const chd = await Chd.open(new Blob([await Bun.file(image).arrayBuffer()]));
for (let i = 0; i < chd.hunks && blocks.length < 200; i++) await chd.hunk(i);
const pcm = new Uint8Array((chd.hunkBytes / FRAME) * SECTOR);

for (let i = 0; i < Number(runs); i++) {
  if (i % 20 === 0) {
    const good = makeEcm();
    await sameReads(new Blob([good as BlobPart]));
    for (let k = 1 + below(3); k > 0; k--) good[below(k > 1 ? good.length : 12)] = below(256);
    await timed("ECM", async () => {
      const b = new Blob([good as BlobPart]);
      const ix = await indexEcm(b);
      await readEcm(b, ix, below(ix.size), 4 << 20);
    });
  }
  if (blocks.length === 0) continue;
  const d = blocks[below(blocks.length)].slice(0);
  for (let k = 1 + below(3); k > 0; k--) d[below(below(2) ? d.length : 40)] = below(256);
  await timed("FLAC", () => flacDecodeStereo(d, pcm));
}
console.log(runs + " runs, " + blocks.length + " FLAC blocks");
for (const [what, n] of problems) console.log(n, what);
process.exit(problems.size ? 1 : 0);
