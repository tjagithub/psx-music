// Joins two format descriptions on struct, offset and bit, and prints where they differ.
// usage: bun scripts/tools/compare-spec.ts OURS.json THEIRS.json
interface Field {
  struct: string;
  offset: number;
  size: number;
  bit?: number;
  meaning: string;
  status?: string;
  source: string;
}

const key = (f: Field) => f.struct + "+" + f.offset + (f.bit === undefined ? "" : " bit " + f.bit);

async function load(path: string): Promise<Map<string, Field>> {
  const fields: Field[] = await Bun.file(path).json();
  const map = new Map(fields.map((f) => [key(f), f]));
  if (map.size !== fields.length) throw new Error(path + ": a field is listed twice");
  return map;
}

const [a, b] = process.argv.slice(2);
if (!a || !b) throw new Error("usage: compare-spec.ts OURS.json THEIRS.json");
const ours = await load(a);
const theirs = await load(b);
const out = {conflict: [] as string[], "only ours": [] as string[], "only theirs": [] as string[]};
let agree = 0;
for (const [k, o] of ours) {
  const t = theirs.get(k);
  if (!t) out["only ours"].push(k + ": " + o.meaning);
  else if (o.meaning === t.meaning && o.size === t.size) agree++;
  else
    out.conflict.push(
      `${k}: ours ${o.meaning} (${o.size}, ${o.status}), theirs ${t.meaning} (${t.size})`,
    );
}
for (const [k, t] of theirs) if (!ours.has(k)) out["only theirs"].push(k + ": " + t.meaning);

console.log("agree:", agree);
for (const [name, rows] of Object.entries(out)) {
  console.log(`\n${name}: ${rows.length}`);
  for (const r of rows) console.log("  " + r);
}
