import {scanFile} from "@psx/scan/files";
import {Library} from "../../../src/library/library";
import {EventDriver} from "../../../src/player/drivers/event";
import {Engine} from "../../../src/player/engine";
import {SLUR, LFO} from "@psx/formats/seq";
// Renders each AKAO song a few seconds; reports bad samples, slur and LFO counts, and voices left keyed after the end.
const f = Bun.file(process.argv[2]) as unknown as File;
Object.defineProperty(f, "name", {value: "disc.bin"});
const r = await scanFile(f, [f], () => {});
const lib = new Library();
lib.add(f.name, r.kind, r, undefined, r.tags);
const sec = +(process.argv[3] ?? 8);
let bad = 0,
  lfos = 0,
  maxVib = 0,
  slurs = 0,
  songs = 0,
  stuck = 0;
for (const s of lib.songs) {
  const b = s.bankId === undefined ? undefined : lib.bank(s.bankId);
  if (!b || !s.seq.driverHz) continue;
  songs++;
  slurs += s.seq.events.filter((e) => e.kind === SLUR).length;
  lfos += s.seq.events.filter((e) => e.kind === LFO).length;
  const e = new Engine();
  e.handle({t: "load", seq: s.seq, bank: b.bank});
  e.handle({t: "opts", loops: 1, fadeSec: 1});
  e.handle({t: "play"});
  const L = new Float32Array(512),
    R = new Float32Array(512);
  let peak = 0;
  for (let n = 0; n < sec * 44100 && !e.ended; n += 512) {
    L.fill(0);
    R.fill(0);
    e.render(L, R, 0, 512);
    for (let i = 0; i < 512; i++) {
      if (!Number.isFinite(L[i]) || !Number.isFinite(R[i])) bad++;
      peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
    }
    const d = e.seqr.driver;
    if (d instanceof EventDriver)
      for (const v of e.spu.voices) if (v.on && d.waiting[v.index]) stuck++;
    for (const l of e.snapshot().rack.lfos)
      if (l.kind === "vib") maxVib = Math.max(maxVib, l.depth);
  }
}
console.log({
  songs,
  bad,
  slurs,
  lfos,
  stuckSlurredBlocks: stuck,
  maxVibCents: Math.round(maxVib),
});
