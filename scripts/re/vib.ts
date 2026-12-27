// Plays a song headless and counts voices that ran vibrato. Usage: bun vib.ts FILE SONG
import {scanFile} from "@psx/scan/files";
import {Library} from "../../src/library/library";
import {Engine} from "../../src/player/engine";
const f = new File([Bun.file(process.argv[2])], "x.bin");
const r = await scanFile(f, [], () => {});
const lib = new Library();
lib.add("x.bin", r.kind, r);
const s = lib.songs.find((x) => x.label.endsWith("Song " + process.argv[3]))!;
const e = new Engine();
e.handle({t: "load", seq: s.seq, bank: lib.bank(s.bankId)!.bank});
e.handle({t: "play"});
const L = new Float32Array(4096),
  R = new Float32Array(4096);
const vib = new Set();
let max = 0;
for (let k = 0; k < (44100 * 30) / 4096; k++) {
  e.render(L, R, 0, 4096);
  for (const l of e.snapshot().rack.lfos)
    if (l.kind === "vib") {
      vib.add(l.ch);
      max = Math.max(max, Math.abs(l.depth));
    }
}
console.log(
  s.label,
  "reverb",
  JSON.stringify(s.seq.reverb),
  "vibrato channels",
  [...vib].join(","),
  "max cents",
  max,
);
