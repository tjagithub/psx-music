// Writes the synthetic disc behind the app's "Try the demo" button: a VAB bank and a looping SEQ.
import {encodeAdpcm, makeDisc, makeSeq, makeVab, sine} from "../../tests/fixtures";

const out = process.argv[2] ?? "public/demo.bin";
// seeded, so the committed disc only changes when this script does
let seed = 1;
const random = () => (seed = (seed * 48271) % 0x7fffffff) / 0x7fffffff;
const square = new Int16Array(28 * 8).map((_, i) => (i % 56 < 28 ? 9000 : -9000));
const noise = new Int16Array(28 * 300).map((_, i) =>
  Math.round((random() * 2 - 1) * 14000 * Math.exp(-i / 1800)),
);
const vab = makeVab(
  {
    0: [{vag: 1, center: 60, mode: 4, adsr1: 0x00ff, adsr2: 0x5fc8}],
    1: [{vag: 2, center: 60, adsr1: 0x00ff, adsr2: 0x5fc6}],
    2: [{vag: 3, center: 60, adsr1: 0x000f, adsr2: 0x1fca}],
  },
  [encodeAdpcm(sine(28 * 64, 56), true), encodeAdpcm(square, true), encodeAdpcm(noise)],
);
const ev: number[] = [
  0x00, 0xc0, 0, 0x00, 0xc1, 1, 0x00, 0xc9, 2, 0x00, 0xb1, 7, 70, 0x00, 0xb0, 99, 20, 0x00, 6, 127,
];
const melody = [72, 76, 79, 76, 74, 77, 81, 77, 72, 76, 79, 84, 83, 79, 74, 71];
const bass = [48, 48, 53, 53, 48, 48, 55, 55];
melody.forEach((n, i) => {
  ev.push(0x00, 0x90, n, 96);
  if (i % 2 === 0) ev.push(0x00, 0x91, bass[(i / 2) % 8], 100);
  ev.push(0x00, 0x99, 60, 110, 0x81, 0x70, 0x80, n, 0); // 240 ticks
  if (i % 2 === 1) ev.push(0x00, 0x81, bass[((i - 1) / 2) % 8], 0);
});
ev.push(0x00, 0xb0, 99, 30, 0x00, 0xff, 0x2f);
const seq = makeSeq(ev, 480, 400000);
await Bun.write(out, makeDisc({"DEMO.VAB": vab, "DEMO.SEQ": seq}));
console.log("wrote", out);
