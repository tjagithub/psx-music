// Prints the first bytes of given tracks and decodes program 0 of the WAVESET bank to check its shape. Usage: bun early.ts IMAGE
import {openDisc} from "/Volumes/dock/projects/psx-music/src/scan/sources";
import {listIso} from "/Volumes/dock/projects/psx-music/src/formats/iso9660";
import {parseWds} from "/Volumes/dock/projects/psx-music/src/formats/fft";
import {decodeSample} from "/Volumes/dock/projects/psx-music/src/spu/adpcm";
const disc = (await openDisc(Bun.file(process.argv[2])))!;
const files = await listIso((o: number, n: number) => disc.src.read(o, n));
const rd = async (name: string) => {
  const f = files.find((x) => x.path === name)!;
  return disc.src.read(f.lba * 2048, f.size);
};
const u16 = (d: Uint8Array, o: number) => d[o] | (d[o + 1] << 8);
for (const [name, t] of [
  ["SOUND/MUSIC_38.SMD", 1],
  ["SOUND/MUSIC_38.SMD", 2],
  ["SOUND/MUSIC_09.SMD", 20],
] as const) {
  const d = await rd(name);
  const p = u16(d, 0x22 + t * 2);
  console.log(
    name,
    t,
    [...d.subarray(p, p + 40)].map((x) => x.toString(16).padStart(2, "0")).join(" "),
  );
}
const w = await rd("SOUND/WAVESET.WD");
const b = parseWds(w, 0)!;
console.log("waveset tag", b.tag, "progs", b.programs.filter(Boolean).length);
for (const i of [0, 1, 2]) {
  const t = b.programs[i]!.tones[0];
  const off = b.headerSize + b.vagOffsets[t.vag];
  const sz = b.vagSizes[t.vag];
  const pcm = decodeSample(w, off, sz).pcm ?? (decodeSample(w, off, sz) as any).data;
  let zc = 0;
  for (let k = 1; k < pcm.length; k++) if (pcm[k - 1] < 0 !== pcm[k] < 0) zc++;
  console.log(
    "prog",
    i,
    "samples",
    pcm.length,
    "zero crossings",
    zc,
    "first",
    [...pcm.subarray(0, 32)].map((x) => Math.round(x / 1000)).join(","),
  );
}
