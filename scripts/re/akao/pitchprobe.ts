import {scanFile} from "../../../src/scan/files";
import {Library} from "../../../src/library/library";
import {Engine} from "../../../src/player/engine";
// Samples the SPU pitch of a channel's voices while a song renders: bun pitchprobe.ts DISC LABEL CH FROM TO
const f = Bun.file(process.argv[2]) as unknown as File;
Object.defineProperty(f, "name", {value: "disc.bin"});
const r = await scanFile(f, [f], () => {});
const lib = new Library();
lib.add(f.name, r.kind, r, undefined, r.tags);
const s = lib.songs.find((x) => new RegExp(process.argv[3]).test(x.label))!;
const ch = +process.argv[4],
  from = +process.argv[5],
  to = +process.argv[6];
const e = new Engine();
e.handle({t: "load", seq: s.seq, bank: lib.bank(s.bankId!)!.bank});
e.handle({t: "opts", loops: 1, fadeSec: 1});
e.handle({t: "play"});
const L = new Float32Array(128),
  R = new Float32Array(128);
const seen = new Map<number, number[]>();
for (let n = 0; n < to * 44100; n += 128) {
  L.fill(0);
  R.fill(0);
  e.render(L, R, 0, 128);
  if (n < from * 44100) continue;
  for (const v of e.spu.voices)
    if (v.on && v.ch === ch) {
      const k = v.note;
      (seen.get(k) ?? (seen.set(k, []), seen.get(k)!)).push(v.pitch + v.lfoSemis * 1e6);
    }
}
for (const [note, ps] of seen) {
  const base = Math.round(0x1000 * 2 ** ((note - 60) / 12));
  const lo = Math.min(...ps),
    hi = Math.max(...ps),
    mid = ps.slice().sort((a, b) => a - b)[ps.length >> 1];
  console.log(
    "note",
    note,
    "samples",
    ps.length,
    "pitch",
    lo,
    mid,
    hi,
    "cents vs median",
    Math.round(1200 * Math.log2(lo / mid)),
    Math.round(1200 * Math.log2(hi / mid)),
  );
}
