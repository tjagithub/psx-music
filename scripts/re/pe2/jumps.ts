// Tests whether f5 hh ll is a relative jump: target = (end of the f5 event) + s16 offset; checks targets land on event starts. Usage: bun jumps.ts FILE [SHOW]
const d = new Uint8Array(await Bun.file(process.argv[2]).arrayBuffer());
const be32 = (p: number) => ((d[p] << 24) | (d[p + 1] << 16) | (d[p + 2] << 8) | d[p + 3]) >>> 0;
const tracks: [number, number][] = [];
for (let i = 0; i + 14 < d.length; i += 2048) {
  if (be32(i) !== 0x4d546864) continue;
  let p = i + 8 + be32(i + 4);
  for (let t = 0; t < ((d[i + 10] << 8) | d[i + 11]); t++) {
    if (be32(p) !== 0x4d54726b) break;
    tracks.push([p + 8, p + 8 + be32(p + 4)]);
    p += 8 + be32(p + 4);
  }
}
const bases: Record<string, number> = {deltaStart: 0, statusAt: 0, afterEvent: 0};
const hitKind = new Map<string, number>();
let n = 0;
let shown = 0;
for (const [a, b] of tracks) {
  let p = a,
    rs = 0;
  const starts = new Set<number>(),
    stat = new Map<number, number>();
  const js: [number, number, number, number][] = [];
  const vl = () => {
    let v = 0,
      x;
    do {
      x = d[p++];
      v = (v << 7) | (x & 0x7f);
    } while (x & 0x80);
    return v;
  };
  while (p < b) {
    const at = p;
    starts.add(at);
    vl();
    const sp = p;
    let st = d[p];
    if (st >= 0x80) {
      p++;
      if (st < 0xf0) rs = st;
    } else st = rs;
    stat.set(at, st);
    if (st === 0xff) {
      p++;
      const k = vl();
      p += k;
      continue;
    }
    if (st === 0xf5) {
      const off = (((d[p] << 8) | d[p + 1]) << 16) >> 16;
      p += 2;
      js.push([at, sp, p, off]);
      continue;
    }
    const hi = st & 0xf0;
    p += st === 0xf6 ? 0 : hi === 0x80 || hi === 0xc0 || hi === 0xd0 ? 1 : 2;
  }
  starts.add(b);
  for (const [at, sp, end, off] of js) {
    n++;
    for (const [k, base] of [
      ["deltaStart", at],
      ["statusAt", sp],
      ["afterEvent", end],
    ] as const)
      if (starts.has(base + off)) bases[k]++;
    const tg = end + off;
    const st = stat.get(tg);
    hitKind.set(
      st === undefined ? (tg === b ? "trackEnd" : "none") : st.toString(16),
      (hitKind.get(st === undefined ? (tg === b ? "trackEnd" : "none") : st.toString(16)) ?? 0) + 1,
    );
    if (shown++ < +(process.argv[3] ?? 0))
      console.log(at.toString(16), "off", off, "->", tg.toString(16), st?.toString(16));
  }
}
console.log(
  "f5 count",
  n,
  "targets on event starts by base",
  JSON.stringify(bases),
  "target status (afterEvent)",
  JSON.stringify([...hitKind]),
);
