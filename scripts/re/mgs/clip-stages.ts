// Usage: bun scripts/re/mgs/clip-stages.ts IMAGE  Lists which STAGE.DIR scripts call each VOX.DAT clip (GCL ints start,end).
import {listIso} from "@psx/disc/iso9660";
import {namesFromJson} from "@psx/formats/mgs-font";
import {scanFile} from "@psx/scan/files";
import {openDisc} from "@psx/scan/sources";
import {buildLayout} from "../../../src/library/sunburst-data";

const img = process.argv[2];
const file = new File([Bun.file(img)], "disc.bin");
const names = namesFromJson(
  (await Bun.file(
    new URL("../../../public/mgs-glyphs.local.json", import.meta.url),
  ).json()) as Record<string, string>,
);
const disc = (await openDisc(file))!;
const files = await listIso((o, n) => disc.src.read(o, n));
const dir = files.find((f) => /STAGE\.DIR$/i.test(f.path))!;
const d = Buffer.from(await disc.src.read(dir.lba * 2048, dir.size));
const n = Math.floor((d.readUInt32LE(0) - 4) / 12);
const st = Array.from({length: n}, (_, i) => ({
  name: d
    .subarray(4 + i * 12, 8 + i * 12)
    .toString("latin1")
    .replaceAll("\0", ""),
  a: d.readUInt32LE(12 + i * 12) * 2048,
  b: 0,
}));
st.forEach((s, i) => (s.b = st[i + 1]?.a ?? d.length));
const title = (s: {a: number; b: number}) =>
  [
    ...d
      .subarray(s.a, s.b)
      .toString("latin1")
      .matchAll(/- ([A-Za-z][A-Za-z0-9 ']{2,30}) -\0/g),
  ].map((m) => m[1]);
const int = (v: number) => {
  const b = Buffer.alloc(5);
  b[0] = 0x0a;
  b.writeUInt32BE(v, 1);
  return b;
};
const r = await scanFile(new File([Bun.file(img)], "x"), [], () => {}, names);
const t = ((r.tracks ?? []) as any[]).filter((x) => x.vox?.path.endsWith("VOX.DAT"));
const l = buildLayout(t, t[0])!;
for (const s of l.slices) {
  const pair = Buffer.concat([int(s.at), int(s.end)]);
  const alts = [
    int(s.at),
    ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((ty) => Buffer.from([ty, s.at >> 8, s.at & 255])),
  ];
  const hit = new Set<string>();
  for (const st1 of st) {
    const reg = d.subarray(st1.a, st1.b);
    if (reg.indexOf(pair) >= 0) hit.add(st1.name);
    else
      for (const [k, a] of alts.entries())
        if (reg.indexOf(a) >= 0 && k === 0) hit.add(st1.name + "?");
  }
  const set = s.tracks[0].part?.set ?? "-";
  console.log(
    s.at + "-" + s.end,
    set.slice(0, 14).padEnd(14),
    [...hit].join(","),
    (s.tracks[0].subtitle ?? "").replaceAll("\n", "/").slice(0, 36),
  );
}
console.log("TITLES");
for (const s of st) console.log(s.name, [...new Set(title(s))].slice(0, 4).join(" | "));
