// Plays a song headless and counts voices that ran vibrato. Usage: bun vib.ts FILE SONG
import {scanFile} from "../../src/scan/files";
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
  for (const v of e.spu.voices)
    if (v.on && v.lfoWave) {
      vib.add(v.ch);
      max = Math.max(max, Math.abs(v.lfoSemis));
    }
}
console.log(
  s.label,
  "reverb",
  JSON.stringify(s.seq.reverb),
  "vibrato channels",
  [...vib].join(","),
  "max semis",
  max,
);
