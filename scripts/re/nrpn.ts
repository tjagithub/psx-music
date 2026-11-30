// Census of CC98/CC99 values and the CC6 data that follows. Usage: bun nrpn.ts FILE
const d = new Uint8Array(await Bun.file(process.argv[2]).arrayBuffer());
const u32 = (p) => (d[p] | (d[p + 1] << 8) | (d[p + 2] << 16) | (d[p + 3] << 24)) >>> 0;
const c = {};
for (let i = 12; i < d.length - 4; i += 4) {
  if (u32(i) !== 0x71735353) continue;
  let p = i + 4 + 256,
    run = 0,
    last = {};
  for (let k = 0; k < 200000 && p < d.length; k++) {
    let s = d[p];
    if (s < 0x80) s = run;
    else p++;
    run = s;
    const t = s & 0xf0;
    if (t === 0xb0) {
      const n = d[p],
        v = d[p + 1];
      if (n === 98 || n === 99) last[s & 15] = n + "=" + v;
      if (n === 6 || n === 96) {
        const key = (last[s & 15] ?? "-") + " cc" + n + "=" + v;
        c[key] = (c[key] ?? 0) + 1;
      }
      if (n === 98 || n === 99) {
        const key = n + "=" + v;
        c[key] = (c[key] ?? 0) + 1;
      }
    }
    if (t === 0x80 || t === 0x90 || t === 0xa0 || t === 0xb0) p += 2;
    else if (t === 0xc0 || t === 0xd0 || t === 0xe0) p += 1;
    else if (s === 0xff) {
      if (d[p] === 0x2f) break;
      p += 3;
    } else break;
    while (d[p++] & 0x80);
  }
}
console.log(JSON.stringify(c, null, 0));
