// CC census over all SSsq in a file: number -> count, plus CC11 values seen. Usage: bun ccs.ts FILE
const d = new Uint8Array(await Bun.file(process.argv[2]).arrayBuffer());
const u32 = (p) => (d[p] | (d[p + 1] << 8) | (d[p + 2] << 16) | (d[p + 3] << 24)) >>> 0;
const cc = {};
const v11 = {};
let song = 0;
const per = [];
for (let i = 12; i < d.length - 4; i += 4) {
  if (u32(i) !== 0x71735353) continue;
  const o = i - 12;
  let p = o + 16 + 256,
    run = 0;
  song++;
  const mine = new Set();
  for (let k = 0; k < 200000 && p < d.length; k++) {
    let s = d[p];
    if (s < 0x80) s = run;
    else p++;
    run = s;
    const t = s & 0xf0;
    if (t === 0xb0) {
      cc[d[p]] = (cc[d[p]] ?? 0) + 1;
      mine.add(d[p]);
      if (d[p] === 11) {
        const key = (s & 15) + ":" + d[p + 1];
        v11[key] = (v11[key] ?? 0) + 1;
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
  per.push(song + ":" + [...mine].sort((a, b) => a - b).join("/"));
}
console.log(JSON.stringify(cc));
console.log("cc11", JSON.stringify(v11));
console.log(per.join("  "));
