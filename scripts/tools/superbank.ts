// How much sample data a shared, content-addressed bank would save across discs.
// Usage: bun scripts/tools/superbank.ts IMAGE... (one group per run)
import {scanFile} from "@psx/scan/files";
import {Library} from "../../src/library/library";

const all = new Map<string, number>();
const discsOf = new Map<string, number>();
let stored = 0;
let perDisc = 0;

for (const path of process.argv.slice(2)) {
  const file = new File([Bun.file(path)], path.replace(/^.*\//u, ""));
  // optilint-disable-next-line await-in-loop -- one disc at a time keeps the drive reading in order
  const found = await scanFile(file, [file], () => {});
  const lib = new Library();
  lib.add(file.name, found.kind, found, undefined, found.tags);
  const own = new Map<string, number>();
  let bytes = 0;
  for (const b of lib.banks)
    for (const [i, o] of b.vagOffsets.entries()) {
      const size = b.vagSizes[i] ?? 0;
      if (size <= 16) continue;
      const data = b.vb.subarray(o, o + size);
      own.set(Bun.hash(data).toString(36), data.length);
      bytes += data.length;
    }
  const unique = [...own.values()].reduce((a, n) => a + n, 0);
  stored += bytes;
  perDisc += unique;
  for (const [key, n] of own) {
    all.set(key, n);
    discsOf.set(key, (discsOf.get(key) ?? 0) + 1);
  }
  console.log(`${mb(bytes)} in ${lib.banks.length} banks, ${mb(unique)} unique  ${file.name}`);
}

function mb(n: number): string {
  return (n / 1e6).toFixed(1) + " MB";
}
const total = [...all.values()].reduce((a, n) => a + n, 0);
const multi = [...all].filter(([k]) => (discsOf.get(k) ?? 0) > 1).reduce((a, [, n]) => a + n, 0);
console.log(`TOTAL banks ${mb(stored)} -> per disc ${mb(perDisc)} -> superbank ${mb(total)}`);
console.log(`${all.size} unique samples; ${mb(multi)} of them appear on 2+ discs`);
