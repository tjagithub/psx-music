// Opens and reads damaged copies of a small CHD: bun scripts/tools/fuzz-chd.ts [RUNS] [IMAGE.chd]
import {join} from "node:path";
import {Chd} from "@psx/scan/chd";
import {openDisc} from "@psx/scan/sources";

const [runs = "20000", image = join(import.meta.dir, "../../tests/data/tiny.chd")] =
  process.argv.slice(2);
const SLOW = 500;
const good = new Uint8Array(await Bun.file(image).arrayBuffer());
const head = new DataView(good.buffer);
const map = Number(head.getBigUint64(40));
const meta = Number(head.getBigUint64(48));

let x = 1;
const below = (n: number): number => {
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  return (x >>> 0) % n;
};
/** The header, the block map, the track list, then anywhere. */
const AREAS = [
  () => 12 + below(112),
  () => map + below(good.length - map),
  () => meta + below(120),
  () => below(good.length),
];

const {map: blocks, dataTrack} = await Chd.open(new Blob([good]));
const inBlock = (at: number): boolean =>
  blocks.offset.some((o, i) => blocks.type[i] < 5 && at >= o && at < o + blocks.length[i]);
const whole = await (await openDisc(new Blob([good])))!.src.read(0, dataTrack.frames * 2048);
const MISSED = "WRONG DATA, not reported";

async function outcome(d: Uint8Array, at: number): Promise<string> {
  try {
    const disc = await openDisc(new Blob([d as BlobPart]));
    if (!disc) return "not a disc";
    const got = await disc.src.read(0, Math.min(disc.src.size, 4 << 20));
    if (disc.chd?.damaged.size) return "read, damage reported";
    // Only the blocks have checksums: a changed track list can rightly read as another disc.
    return inBlock(at) && Buffer.compare(got, whole) ? MISSED : "read";
  } catch (e) {
    const text = e instanceof Error ? e.message : String(e);
    return text.replace(/CHD codec .* is/s, "CHD codec is").replace(/\d+/g, "N");
  }
}

const tally = new Map<string, number>();
let slow = 0;
for (let i = 0; i < Number(runs); i++) {
  const d = good.slice();
  const at = Math.min(AREAS[i % AREAS.length](), d.length - 1);
  d[at] = [0, 255, below(256)][below(3)];
  const from = performance.now();
  const end = await outcome(d, at);
  tally.set(end, (tally.get(end) ?? 0) + 1);
  if (performance.now() - from < SLOW) continue;
  slow++;
  console.log("SLOW: byte", at, "set to", d[at], end);
}
for (const [end, n] of [...tally].sort((a, b) => b[1] - a[1])) console.log(n, end);
process.exit(slow || tally.has(MISSED) ? 1 : 0);
