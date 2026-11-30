// Per-track loop start and loop length of an FFT song under different opcode argument counts. Usage: bun lens.ts IMAGE SMD OP=N...
import {openDisc} from "/Volumes/dock/projects/psx-music/src/scan/sources";
import {listIso} from "/Volumes/dock/projects/psx-music/src/formats/iso9660";
import {ARGS, FftTrack} from "./fftcopy";
const disc = (await openDisc(Bun.file(process.argv[2])))!;
const files = await listIso((o: number, n: number) => disc.src.read(o, n));
const f = files.find((x) => x.path === process.argv[3])!;
const d = await disc.src.read(f.lba * 2048, f.size);
for (const kv of process.argv.slice(4)) {
  const [k, v] = kv.split("=");
  ARGS[parseInt(k, 16)] = +v;
}
const u16 = (o: number) => d[o] | (d[o + 1] << 8);
const nt = d[0x14],
  size = u16(8);
const out = {emit() {}};
const rows = [];
for (let t = 0; t < nt; t++) {
  const tr = new FftTrack(d, u16(0x22 + t * 2), size);
  for (let n = 0; n < 200000 && !tr.done && !tr.jumped; n++) tr.step(out as any);
  rows.push(
    "t" + t + ":" + (tr.jumped ? tr.loopTick + "+" + (tr.tick - tr.loopTick) : "end " + tr.tick),
  );
}
console.log(rows.join(" "));
