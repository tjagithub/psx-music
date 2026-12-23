// Plays every KDT1 song: bars against notes, what stays unplayed, hung notes. Usage: bun kdt-check.ts IMAGE
import {scanFile} from "@psx/scan/files";
import {buildTimeline} from "@psx/formats/timeline";
import {Library} from "../../src/library/library";
import {leftOut} from "../../src/library/drivers";
import {rackPlan} from "../../src/player/rack-plan";
import {Engine} from "../../src/player/engine";

const file = new File([Bun.file(process.argv[2])], "disc.chd");
const found = await scanFile(file, [file], () => {});
const lib = new Library();
lib.add("disc", found.kind, found, undefined, found.tags);
const left: Record<string, number> = {};
const units: Record<string, number> = {};
const B = 4096;
const [L, R] = [new Float32Array(B), new Float32Array(B)];
for (const s of lib.songs.filter((x) => x.family === "kdt")) {
  for (const [k, n] of Object.entries(leftOut("kdt", s.seq))) left[k] = (left[k] ?? 0) + n;
  const bank = lib.bank(s.bankId)?.bank ?? null;
  for (const u of rackPlan(s.seq, bank).units) units[u.id] = (units[u.id] ?? 0) + 1;
  const tl = buildTimeline(s.seq, 2, 0);
  const m = tl.meter;
  const bars = (m.sections ?? []).map((x) => x.len / 120);
  if (bars.length > 1 || tl.duration > 20)
    console.log(
      s.label,
      m.perBar + "/" + m.note,
      "sixteenths per bar",
      bars.slice(0, 14).join(" "),
    );
  const eng = new Engine();
  eng.handle({t: "load", seq: s.seq, bank});
  eng.handle({t: "play"});
  let peak = 0;
  let bad = 0;
  for (let i = 0; i < (20 * 44100) / B; i++) {
    eng.render(L, R, 0, B);
    for (const x of L) if (!Number.isFinite(x)) bad++;
    peak = Math.max(peak, eng.spu.peakL, eng.spu.peakR);
  }
  if (bad || peak >= 1)
    console.log("  PROBLEM", s.label, "peak", peak.toFixed(2), "bad samples", bad);
}
console.log("songs by effect", units, "left out", left);
