import {scanFile} from "../../../src/scan/files";
import {Library} from "../../../src/library/library";
import {Engine} from "../../../src/player/engine";
// Pitch of a channel's newest keyed voice every STEP s: bun pitchline.ts DISC LABEL CH FROM TO STEP
const f = Bun.file(process.argv[2]) as unknown as File;
Object.defineProperty(f, "name", {value: "disc.bin"});
const r = await scanFile(f, [f], () => {});
const lib = new Library();
lib.add(f.name, r.kind, r, undefined, r.tags);
const s = lib.songs.find((x) => new RegExp(process.argv[3]).test(x.label))!;
const [ch, from, to, step] = process.argv.slice(4).map(Number);
const e = new Engine();
e.handle({t: "load", seq: s.seq, bank: lib.bank(s.bankId!)!.bank});
e.handle({t: "opts", loops: 1, fadeSec: 1});
e.handle({t: "play"});
const L = new Float32Array(128),
  R = new Float32Array(128);
const out = [];
let next = from;
for (let n = 0; n < to * 44100; n += 128) {
  L.fill(0);
  R.fill(0);
  e.render(L, R, 0, 128);
  if (n / 44100 < next) continue;
  next += step;
  const v = e.spu.voices
    .filter((x) => x.on && x.ch === ch)
    .sort((a, b) => b.startedAt - a.startedAt)[0];
  out.push(
    (n / 44100).toFixed(2)
      + " "
      + (v
        ? "n"
          + v.note
          + " p"
          + v.pitch
          + (v.glide ? " g" + v.glide + "@" + v.glideAt + "/" + v.glideLen : "")
        : "-"),
  );
}
console.log(out.join(" | "));
