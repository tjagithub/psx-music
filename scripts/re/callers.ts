// Lists jal call sites of each target address. Usage: bun callers.ts HEX...
const d = new Uint8Array(
  await Bun.file(process.env.TEXT ?? "/tmp/psxdbg/ape/text.bin").arrayBuffer(),
);
const base = 0x80010000;
for (const h of process.argv.slice(2)) {
  const t = parseInt(h, 16) >>> 0,
    enc = (0x0c000000 | ((t >>> 2) & 0x3ffffff)) >>> 0;
  const hits = [];
  for (let i = 0; i + 4 <= d.length; i += 4)
    if ((d[i] | (d[i + 1] << 8) | (d[i + 2] << 16) | (d[i + 3] << 24)) >>> 0 === enc)
      hits.push((base + i).toString(16));
  console.log(h, hits.join(" "));
}
