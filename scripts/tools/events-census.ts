// Totals what each driver's songs send that the player leaves out, to rank the gaps.
// Usage: bun scripts/tools/events-census.ts IMAGE...
import {scanFile} from "@psx/scan/files";
import {leftOut} from "../../src/library/drivers";

interface Family {
  songs: number;
  events: Map<string, {songs: number; times: number}>;
}
const families = new Map<string, Family>();
const toneFields = {banks: 0, vibrato: 0, portamento: 0};

for (const path of process.argv.slice(2)) {
  const file = new File([Bun.file(path)], path.replace(/^.*\//, ""));
  // optilint-disable-next-line await-in-loop -- one disc at a time keeps the drive reading in order
  const r = await scanFile(file, [file], () => {});
  console.error(file.name + ": " + r.seqs.length + " songs");
  for (const s of r.seqs) {
    const f = families.get(s.family) ?? {songs: 0, events: new Map()};
    families.set(s.family, f);
    f.songs++;
    for (const [label, n] of Object.entries(leftOut(s.family, s.seq))) {
      const e = f.events.get(label) ?? {songs: 0, times: 0};
      f.events.set(label, {songs: e.songs + 1, times: e.times + n});
    }
  }
  for (const b of r.banks) {
    if (b.family !== "sony") continue;
    const tones = b.programs.flatMap((p) => p?.tones ?? []);
    toneFields.banks++;
    if (tones.some((t) => t.vibW)) toneFields.vibrato++;
    if (tones.some((t) => t.porW)) toneFields.portamento++;
  }
}

for (const [name, f] of families) {
  console.log("\n== " + name + ": " + f.songs + " songs");
  for (const [label, e] of [...f.events].sort((a, b) => b[1].songs - a[1].songs))
    console.log(
      "  "
        + label.padEnd(8)
        + String(e.songs).padStart(5)
        + " songs"
        + String(e.times).padStart(9)
        + " times",
    );
}
console.log("\nlibsnd banks with tone fields set:", toneFields);
