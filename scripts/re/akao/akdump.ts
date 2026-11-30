import {scanFile} from "../../../src/scan/files";
import {Library} from "../../../src/library/library";
import {LFO, NOTE_ON, PROGRAM, TEMPO} from "../../../src/formats/seq";
// Dumps a song's LFO events with times and channels: bun akdump.ts DISC LABEL-REGEX [maxSec]
const f = Bun.file(process.argv[2]) as unknown as File;
Object.defineProperty(f, "name", {value: "disc.bin"});
const r = await scanFile(f, [f], () => {});
const lib = new Library();
lib.add(f.name, r.kind, r, undefined, r.tags);
const s = lib.songs.find((x) => new RegExp(process.argv[3]).test(x.label))!;
const maxSec = +(process.argv[4] ?? 40);
const T = ["vib", "trem", "pan"],
  F = ["off", "on", "rate", "delay", "depth", "slide"];
let t = 0,
  tempo = s.seq.tempo;
const notes = new Map<number, number>();
const prog = new Map<number, number>();
console.log(s.label, "tempo", tempo);
for (const e of s.seq.events) {
  t += (e.delta * tempo) / 1e6 / s.seq.resolution;
  if (t > maxSec) break;
  if (e.kind === TEMPO) {
    tempo = e.a;
    console.log(t.toFixed(2), "tempo", (60e6 / e.a).toFixed(1), "bpm");
  }
  if (e.kind === PROGRAM) prog.set(e.ch, e.a);
  if (e.kind === NOTE_ON) notes.set(e.ch, (notes.get(e.ch) ?? 0) + 1);
  if (e.kind === LFO) {
    const f = e.a & 7,
      b =
        f === 5
          ? "len " + (e.b >>> 16) + " to 0x" + (e.b & 0xffff).toString(16)
          : f === 4
            ? "0x" + e.b.toString(16)
            : e.b;
    console.log(t.toFixed(2), "ch" + e.ch, "p" + prog.get(e.ch), T[e.a >> 3], F[f], b);
  }
}
console.log("notes per channel", [...notes].map(([c, n]) => c + ":" + n).join(" "));
