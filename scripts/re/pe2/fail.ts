// Under a length rule (note-off data bytes OFF, f5/f6 data bytes), shows where failing PE2 tracks go wrong. Usage: bun fail.ts FILE OFF F5 F6 [N]
const d = new Uint8Array(await Bun.file(process.argv[2]).arrayBuffer());
const [OFF, F5, F6] = process.argv.slice(3, 6).map(Number);
const be32 = (p: number) => ((d[p] << 24) | (d[p + 1] << 16) | (d[p + 2] << 8) | d[p + 3]) >>> 0;
const tracks: [number, number, number][] = [];
for (let i = 0; i + 14 < d.length; i += 2048) {
  if (be32(i) !== 0x4d546864) continue;
  let p = i + 8 + be32(i + 4);
  for (let t = 0; t < ((d[i + 10] << 8) | d[i + 11]); t++) {
    if (be32(p) !== 0x4d54726b) break;
    tracks.push([p + 8, p + 8 + be32(p + 4), i]);
    p += 8 + be32(p + 4);
  }
}
const hx = (a: number, b: number) =>
  [...d.subarray(a, b)].map((x) => x.toString(16).padStart(2, "0")).join(" ");
let ok = 0,
  shown = 0;
for (const [a, b, m] of tracks) {
  let p = a,
    good = false,
    rs = 0;
  const log: string[] = [];
  const vl = () => {
    let v = 0,
      x;
    do {
      x = d[p++];
      v = (v << 7) | (x & 0x7f);
    } while (x & 0x80);
    return v;
  };
  for (let k = 0; k < 100000 && p < b; k++) {
    const at = p;
    vl();
    let st = d[p];
    if (st >= 0x80) {
      p++;
      if (st < 0xf0) rs = st;
    } else st = rs;
    if (st === 0xff) {
      const ty = d[p++];
      const n = vl();
      p += n;
      log.push(hx(at, p));
      if (ty === 0x2f && process.env.STOP) {
        good = p === b;
        if (!good) log.push("END at " + (p - b));
        break;
      }
      continue;
    }
    const hi = st & 0xf0;
    p +=
      st === 0xf5
        ? F5
        : st === 0xf6
          ? F6
          : hi === 0xf0
            ? 2
            : hi === 0x80
              ? OFF
              : hi === 0xc0 || hi === 0xd0
                ? 1
                : 2;
    log.push(hx(at, p));
  }
  if (!process.env.STOP) good = p === b;
  if (good) {
    ok++;
    continue;
  }
  if (shown++ < +(process.argv[6] ?? 2))
    console.log(
      "MThd",
      m.toString(16),
      "track",
      a.toString(16),
      "len",
      b - a,
      "\n  " + log.slice(-14).join("\n  "),
    );
}
console.log("ok", ok, "/", tracks.length);
