// Reports sound banks on a disc that overlap: same samples, or wholly contained in another bank.
// Usage: bun scripts/tools/banks.ts IMAGE [--similar 0.8]
import {scanFile} from "@psx/scan/files";
import {soundKeys} from "../../src/library/bank-fold";
import {Library} from "../../src/library/library";

const args = process.argv.slice(2);
const at = args.indexOf("--similar");
const threshold = at >= 0 ? Number(args.splice(at, 2)[1]) : 0.8;
const path = args[0];
if (!path) throw new Error("usage: bun scripts/tools/banks.ts IMAGE [--similar 0.8]");

const file = new File([Bun.file(path)], path.replace(/^.*\//u, ""));
const found = await scanFile(file, [file], () => {});
const lib = new Library();
lib.add(file.name, found.kind, found, undefined, found.tags);

const banks = lib.banks.map((b) => ({
  name: b.label,
  samples: new Set(
    b.vagOffsets.flatMap((o, i) =>
      b.vagSizes[i] > 16 ? [Bun.hash(b.vb.subarray(o, o + b.vagSizes[i])).toString(36)] : [],
    ),
  ),
  programs: soundKeys(b),
}));
type Info = (typeof banks)[number];

const shared = (a: Set<string>, b: Set<string>): number => [...a].filter((x) => b.has(x)).length;
const contains = (big: Info, small: Info): boolean =>
  shared(small.programs, big.programs) === small.programs.size;

const slots = banks.reduce((n, b) => n + b.samples.size, 0);
const distinct = new Set(banks.flatMap((b) => [...b.samples])).size;
console.log(`${found.banks.length} banks found, ${banks.length} after merging exact copies`);
console.log(`${slots} sample entries, ${distinct} distinct`);

console.log("\nContained in another bank (same programs, settings and samples):");
for (const a of banks) {
  const hosts = banks.filter((b) => b !== a && contains(b, a));
  if (hosts.length > 0) console.log(`  ${a.name} in ${hosts.map((b) => b.name).join(", ")}`);
}

const same: string[] = [];
let similar = 0;
for (const [i, a] of banks.entries())
  for (const b of banks.slice(i + 1)) {
    const c = shared(a.samples, b.samples);
    const ratio = c / (a.samples.size + b.samples.size - c);
    if (ratio === 1) same.push(`  ${a.name} / ${b.name}`);
    else if (ratio >= threshold) similar++;
  }
console.log(["\nSame samples, set up differently or not:", ...same].join("\n"));
console.log(`\n${similar} other pairs share at least ${threshold * 100}% of their samples`);
