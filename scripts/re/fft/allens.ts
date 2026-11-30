// Flags FFT songs whose looping tracks have different loop lengths (a sign of a misread opcode). Usage: bun allens.ts IMAGE
import {openDisc} from "/Volumes/dock/projects/psx-music/src/scan/sources";
import {listIso} from "/Volumes/dock/projects/psx-music/src/formats/iso9660";
import {FftTrack} from "./fftcopy";
const disc = (await openDisc(Bun.file(process.argv[2])))!;
const files = await listIso((o: number, n: number) => disc.src.read(o, n));
let ok = 0;
for (const f of files.filter((x) => /MUSIC_\d+\.SMD$/i.test(x.path))) {
  const d = await disc.src.read(f.lba * 2048, f.size);
  const u16 = (o: number) => d[o] | (d[o + 1] << 8);
  const lens = new Map<number, number[]>();
  for (let t = 0; t < d[0x14]; t++) {
    const tr = new FftTrack(d, u16(0x22 + t * 2), u16(8));
    for (let n = 0; n < 200000 && !tr.done && !tr.jumped; n++) tr.step({emit() {}} as any);
    if (tr.jumped) {
      const L = tr.tick - tr.loopTick;
      lens.set(L, [...(lens.get(L) ?? []), t]);
    }
  }
  if (lens.size > 1) console.log(f.path, JSON.stringify([...lens]));
  else ok++;
}
console.log("consistent", ok);
