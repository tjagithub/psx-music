// Programs with overlapping tone ranges, split by program byte 0 bit 7 (driver: clear = first match only). Usage: bun layers.ts FILE
const d = new Uint8Array(await Bun.file(process.argv[2]).arrayBuffer());
const u32 = (p) => (d[p] | (d[p + 1] << 8) | (d[p + 2] << 16) | (d[p + 3] << 24)) >>> 0;
const u16 = (p) => d[p] | (d[p + 1] << 8);
const st = {solo: 0, soloOverlap: 0, layer: 0, layerOverlap: 0};
const ex = [];
for (let i = 12; i < d.length - 4; i += 4) {
  if (u32(i) !== 0x64685353 || u32(i + 4) === 0xffffffff) continue;
  const o = i - 12,
    pt = o + u32(o + 16),
    max = u16(pt);
  for (let p = 0; p <= max; p++) {
    const off = u16(pt + 2 + 2 * p);
    if (off === 0xffff) continue;
    const pr = pt + off;
    if (d[pr] === 0xff) continue;
    const n = (d[pr] & 0x7f) + 1,
      layer = !!(d[pr] & 0x80);
    const r = [...Array(n)].map((_, k) => [d[pr + 8 + 16 * k], d[pr + 9 + 16 * k]]);
    const ov = r.some(([a, b], x) => r.some(([c, e], y) => y > x && a <= e && c <= b));
    st[layer ? "layer" : "solo"]++;
    if (ov) {
      st[layer ? "layerOverlap" : "soloOverlap"]++;
      if (!layer && ex.length < 12) ex.push(o.toString(16) + " P" + p + " " + JSON.stringify(r));
    }
  }
}
console.log(JSON.stringify(st));
console.log(ex.join("\n"));
