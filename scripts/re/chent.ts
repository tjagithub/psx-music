// Census of SSsq channel-entry bytes 5..15 and CC2 values. Usage: bun chent.ts FILE
const d = new Uint8Array(await Bun.file(process.argv[2]).arrayBuffer());
const u32 = (p) => (d[p] | (d[p + 1] << 8) | (d[p + 2] << 16) | (d[p + 3] << 24)) >>> 0;
const by = {};
for (let i = 12; i < d.length - 4; i += 4) {
  if (u32(i) !== 0x71735353) continue;
  for (let c = 0; c < 16; c++) {
    const e = i + 4 + c * 16;
    if (d[e + 2] === 0xff) continue;
    for (let k = 5; k < 16; k++) {
      const key = k + ":" + d[e + k];
      by[key] = (by[key] ?? 0) + 1;
    }
  }
}
console.log(JSON.stringify(by));
