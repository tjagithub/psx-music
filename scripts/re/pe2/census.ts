// Census over PE2 MIDI tracks (note-off 1 byte, f5 2, f6 0): statuses, CCs, NRPN (99/98 then 6), metas, program numbers vs bank size. Usage: bun census.ts FILE...
const st = new Map<string, number>();
const bump = (k: string) => st.set(k, (st.get(k) ?? 0) + 1);
let banks = 0,
  songs = 0;
for (const f of process.argv.slice(2)) {
  const d = new Uint8Array(await Bun.file(f).arrayBuffer());
  const be32 = (p: number) => ((d[p] << 24) | (d[p + 1] << 16) | (d[p + 2] << 8) | d[p + 3]) >>> 0;
  for (let i = 0; i + 14 < d.length; i += 2048) {
    if (be32(i) === 0x68535042) banks++;
    if (be32(i) !== 0x4d546864) continue;
    songs++;
    const np = be32(i - 0x800) === 0x684d504b ? d[i - 0x800 + 7] : -1;
    bump("fmt" + d[i + 9] + " ppq" + ((d[i + 12] << 8) | d[i + 13]));
    let p = i + 8 + be32(i + 4);
    for (let t = 0; t < ((d[i + 10] << 8) | d[i + 11]); t++) {
      const end = p + 8 + be32(p + 4);
      p += 8;
      let rs = 0;
      const nr: Record<number, number> = {};
      const chs = new Set<number>();
      const vl = () => {
        let v = 0,
          x;
        do {
          x = d[p++];
          v = (v << 7) | (x & 0x7f);
        } while (x & 0x80);
        return v;
      };
      while (p < end) {
        vl();
        let s = d[p];
        if (s >= 0x80) {
          p++;
          if (s < 0xf0) rs = s;
        } else s = rs;
        const hi = s & 0xf0;
        if (s === 0xff) {
          const ty = d[p++];
          const n = vl();
          bump("meta " + ty.toString(16) + (ty === 0x51 ? "" : ty === 0x2f ? "" : " len" + n));
          p += n;
          continue;
        }
        if (s === 0xf5) {
          p += 2;
          bump("f5");
          continue;
        }
        if (s === 0xf6) {
          bump("f6");
          continue;
        }
        if (s >= 0xf0) {
          bump("other " + s.toString(16));
          p += 2;
          continue;
        }
        chs.add(s & 15);
        if (hi === 0xb0) {
          const c = d[p],
            v = d[p + 1];
          bump("cc" + c);
          if (c === 99 || c === 98) nr[c] = v;
          if (c === 6) bump("nrpn " + nr[99] + "/" + nr[98] + " data" + "=" + v);
          if (c === 99 && (v === 20 || v === 30)) nr[98] = -1;
        }
        if (hi === 0xc0) {
          bump("prog" + (np >= 0 && d[p] >= np ? " OUT OF RANGE" : " ok"));
        }
        if (hi === 0xa0) bump("a0");
        if (hi === 0xd0) bump("d0");
        if (hi === 0xe0) bump("bend");
        p += hi === 0x80 || hi === 0xc0 || hi === 0xd0 ? 1 : 2;
      }
      bump("channels per track " + chs.size);
      p = end;
    }
  }
}
console.log(
  "songs",
  songs,
  "hSPK? n/a",
  [...st]
    .sort()
    .map(([k, v]) => k + "=" + v)
    .join("\n"),
);
