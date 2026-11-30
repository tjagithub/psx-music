// Scans a MIPS binary for I-type instructions with given immediates (addiu/slti/sltiu/andi/ori/xori/beq-free). Usage: bun imm.ts FILE BASEHEX IMMHEX...
const d = new Uint8Array(await Bun.file(process.argv[2]).arrayBuffer());
const base = parseInt(process.argv[3], 16);
const want = new Set(process.argv.slice(4).map((h) => parseInt(h, 16)));
const ops: Record<number, string> = {
  9: "addiu",
  10: "slti",
  11: "sltiu",
  12: "andi",
  13: "ori",
  14: "xori",
  15: "lui",
};
const hits = new Map<number, string[]>();
for (let i = 0; i + 4 <= d.length; i += 4) {
  const w = (d[i] | (d[i + 1] << 8) | (d[i + 2] << 16) | (d[i + 3] << 24)) >>> 0;
  const op = w >>> 26,
    imm = w & 0xffff;
  if (!ops[op] || !want.has(imm)) continue;
  const rs = (w >>> 21) & 31,
    rt = (w >>> 16) & 31;
  hits.set(imm, [
    ...(hits.get(imm) ?? []),
    (base + i).toString(16) + " " + ops[op] + " r" + rt + ",r" + rs,
  ]);
}
for (const [k, v] of hits) console.log(k.toString(16), v.length, v.slice(0, 30).join(" | "));
