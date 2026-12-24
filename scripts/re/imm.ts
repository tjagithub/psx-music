// Finds lui/ori|addiu pairs building given 32-bit constants, and lone immediates. Usage: bun imm.ts HEX...
const d = new Uint8Array(
  await Bun.file(process.env.TEXT ?? "/tmp/psxdbg/ape/text.bin").arrayBuffer(),
);
const base = 0x80010000;
const want = new Set(process.argv.slice(2).map((h) => parseInt(h, 16) >>> 0));
const w = (i) => d[i] | (d[i + 1] << 8) | (d[i + 2] << 16) | (d[i + 3] << 24);
const hi = new Map();
for (let i = 0; i + 4 <= d.length; i += 4) {
  const x = w(i) >>> 0,
    op = x >>> 26,
    rs = (x >>> 21) & 31,
    rt = (x >>> 16) & 31,
    imm = x & 0xffff;
  if (op === 15) hi.set(rt, [imm, i]);
  if ((op === 13 || op === 9) && hi.has(rs)) {
    const [h, at] = hi.get(rs);
    const v = op === 13 ? ((h << 16) | imm) >>> 0 : ((h << 16) + ((imm << 16) >> 16)) >>> 0;
    if (want.has(v) && i - at < 64) console.log((base + i).toString(16), v.toString(16));
  }
  if ((x & 0xfc000000) === 0x08000000 || (x & 0xfc000000) === 0x0c000000) hi.clear();
}
