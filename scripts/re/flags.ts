// Census: SSsq master byte, channels with notes but no CC7 before the first note, tone byte-15 flags, bend-range source. Usage: bun flags.ts FILE
const d = new Uint8Array(await Bun.file(process.argv[2]).arrayBuffer());
const u32 = (p) => (d[p] | (d[p + 1] << 8) | (d[p + 2] << 16) | (d[p + 3] << 24)) >>> 0;
const u16 = (p) => d[p] | (d[p + 1] << 8);
const masters = {},
  noCc7 = [];
const flags = {};
let bendDiff = 0,
  f10 = 0;
const b14 = {};
for (let i = 12; i < d.length - 4; i += 4) {
  const tag = u32(i);
  if (tag === 0x71735353) {
    const o = i - 12;
    masters[u16(o)] = (masters[u16(o)] ?? 0) + 1;
    let p = o + 16 + 256,
      run = 0;
    const cc7 = new Set(),
      bad = new Set();
    for (let k = 0; k < 200000 && p < d.length; k++) {
      let s = d[p];
      if (s < 0x80) s = run;
      else p++;
      run = s;
      const t = s & 0xf0,
        ch = s & 15;
      if (t === 0xb0 && d[p] === 7) cc7.add(ch);
      if (t === 0x90 && d[p + 1] && !cc7.has(ch)) bad.add(ch);
      if (t === 0x80 || t === 0x90 || t === 0xa0 || t === 0xb0) p += 2;
      else if (t === 0xc0 || t === 0xd0 || t === 0xe0) p += 1;
      else if (s === 0xff) {
        if (d[p] === 0x2f) break;
        p += 3;
      } else break;
      while (d[p++] & 0x80);
    }
    if (bad.size > 0) noCc7.push("@" + o.toString(16) + ":" + [...bad].join(","));
  }
  if (tag === 0x64685353 && u32(i + 4) !== 0xffffffff) {
    const o = i - 12,
      pt = o + u32(o + 16),
      max = u16(pt);
    for (let p = 0; p <= max; p++) {
      const off = u16(pt + 2 + 2 * p);
      if (off === 0xffff) continue;
      const pr = pt + off,
        kit = d[pr] === 0xff,
        n = kit ? d[pr + 7] - d[pr + 6] + 1 : (d[pr] & 0x7f) + 1;
      for (let k = 0; k < n; k++) {
        const t = pr + 8 + 16 * k;
        if (kit && u16(t + 4) === 0xffff) continue;
        const f = d[t + 15];
        flags[f.toString(16)] = (flags[f.toString(16)] ?? 0) + 1;
        b14[d[t + 14]] = (b14[d[t + 14]] ?? 0) + 1;
        if (f & 0x10) {
          f10++;
          if (d[pr + 4] !== d[t + 13]) bendDiff++;
        }
      }
    }
  }
}
console.log("masters", JSON.stringify(masters));
console.log("no cc7 before first note", noCc7.length, noCc7.slice(0, 20).join(" "));
console.log("tone flags", JSON.stringify(flags));
console.log("byte14", JSON.stringify(b14));
console.log("flag10", f10, "prog4 != tone13", bendDiff);
