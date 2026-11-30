// Dumps SShd header words 0x14/0x18 and the LFO wave table of the first banks. Usage: bun lfo.ts FILE
const d = new Uint8Array(await Bun.file(process.argv[2]).arrayBuffer());
const u32 = (p) => (d[p] | (d[p + 1] << 8) | (d[p + 2] << 16) | (d[p + 3] << 24)) >>> 0;
const u16 = (p) => d[p] | (d[p + 1] << 8);
let n = 0;
for (let i = 12; i < d.length - 4 && n < 4; i += 4) {
  if (u32(i) !== 0x64685353 || u32(i + 4) === 0xffffffff) continue;
  const o = i - 12;
  n++;
  const hdr = [0, 4, 8, 12, 16, 20, 24, 28].map((k) => u32(o + k).toString(16));
  const w = o + u32(o + 0x18),
    cnt = u16(w);
  const offs = [...Array(cnt)].map((_, k) => u16(w + 2 + 2 * k));
  console.log("@" + o.toString(16), hdr.join(" "), "cnt", cnt, "offs", offs.join(","));
  console.log(" vel", [...d.subarray(o + u32(o + 0x14), o + u32(o + 0x14) + 8)].join(","));
  for (const f of offs.slice(0, 3)) console.log(" w", [...d.subarray(w + f, w + f + 64)].join(","));
}
