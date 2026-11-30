// Census of FFT smds songs: percussion mode use, drum tables, notes before any program, bank selects. Usage: bun census.ts IMAGE
import {openDisc} from "/Volumes/dock/projects/psx-music/src/scan/sources";
import {listIso} from "/Volumes/dock/projects/psx-music/src/formats/iso9660";
const disc = (await openDisc(Bun.file(process.argv[2])))!;
const files = await listIso((o: number, n: number) => disc.src.read(o, n));
const DELTA = [0, 192, 144, 96, 72, 64, 48, 36, 32, 24, 18, 16, 12, 9, 8, 6, 4, 3, 2];
const ARGS: Record<number, number> = {
  0x80: 1,
  0x81: 1,
  0x94: 1,
  0x98: 1,
  0xa0: 1,
  0xac: 1,
  0xe0: 1,
  0xe1: 1,
  0xe2: 2,
  0xe8: 1,
  0xea: 2,
  0xc2: 1,
  0xc9: 1,
  0xca: 1,
  0xc4: 1,
  0xc5: 1,
  0x97: 2,
  0xa2: 2,
  0xa9: 1,
  0xad: 1,
  0xb8: 3,
  0xc6: 1,
  0xc7: 2,
  0xc8: 1,
  0xd0: 1,
  0xd1: 1,
  0xd2: 1,
  0xd4: 2,
  0xd6: 1,
  0xd7: 1,
  0xd8: 3,
  0xd9: 3,
  0xe3: 1,
  0xe4: 3,
  0xe5: 3,
  0xe9: 1,
  0xeb: 1,
  0xec: 3,
  0xed: 3,
  0xf8: 3,
  0xf9: 2,
  0xfb: 1,
  0xfc: 2,
  0xfd: 1,
  0xfe: 1,
};
const known = new Set([
  0x90,
  0x91,
  0x95,
  0x96,
  0x99,
  0x9a,
  0xae,
  0xaf,
  0xb0,
  0xb1,
  0xb2,
  0xba,
  0xbb,
  0xc0,
  ...Object.keys(ARGS).map(Number),
]);
const u16 = (d: Uint8Array, o: number) => d[o] | (d[o + 1] << 8);
const unknownOps = new Map<number, number>();
let songs = 0;
const rows: string[] = [];
for (const f of files.filter((x) => /\.SMD$/i.test(x.path))) {
  const d = await disc.src.read(f.lba * 2048, f.size);
  for (let o = 0; o + 4 < d.length; o += 4) {
    if (!(d[o] === 0x73 && d[o + 1] === 0x6d && d[o + 2] === 0x64 && d[o + 3] === 0x73)) continue;
    songs++;
    const size = u16(d, o + 8),
      nt = d[o + 0x14],
      nperc = d[o + 0x15],
      wds = u16(d, o + 0x16),
      pp = u16(d, o + 0x20);
    const perc = [...d.subarray(o + pp, o + pp + nperc * 5)];
    const tr: string[] = [];
    for (let t = 0; t < nt; t++) {
      let p = o + u16(d, o + 0x22 + t * 2);
      const end = o + size;
      let prog = -1,
        percOn = false,
        early = 0,
        percNotes = 0,
        progs = new Set<number>(),
        fe = 0,
        ae = 0;
      for (let n = 0; p < end && n < 20000; n++) {
        const op = d[p++];
        if (op < 0x80) {
          const data = d[p++];
          if (!DELTA[data % 19]) p++;
          if (prog < 0 && !percOn) early++;
          if (percOn) percNotes++;
          continue;
        }
        if (op === 0x90) break;
        if (!known.has(op)) {
          unknownOps.set(op, (unknownOps.get(op) ?? 0) + 1);
          console.log(
            "op",
            op.toString(16),
            f.path,
            "t" + t,
            "next",
            [...d.subarray(p, p + 6)].map((x) => x.toString(16)).join(" "),
          );
        }
        if (op === 0xac) {
          prog = d[p];
          progs.add(prog);
        }
        if (op === 0xae) {
          percOn = true;
          ae++;
        }
        if (op === 0xaf) percOn = false;
        if (op === 0xfe) fe++;
        p += ARGS[op] ?? 0;
      }
      if (early || ae || fe)
        tr.push(
          "t"
            + t
            + (early ? " early" + early : "")
            + (ae ? " perc" + percNotes : "")
            + (fe ? " fe" + fe : "")
            + " progs "
            + [...progs].join(","),
        );
    }
    rows.push(
      f.path
        + "@"
        + o.toString(16)
        + " wds "
        + wds
        + " drums "
        + nperc
        + (nperc ? " [" + perc.join(" ") + "]" : "")
        + " | "
        + tr.join("; "),
    );
  }
}
console.log(
  "songs",
  songs,
  "unknown ops",
  JSON.stringify([...unknownOps].map(([k, v]) => k.toString(16) + ":" + v)),
);
console.log(rows.filter((r) => r.includes("|  ") === false && r.split("| ")[1]).join("\n"));
