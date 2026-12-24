// Dev tool: scans files like the app does and prints what it found.
// Usage: bun scripts/tools/probe.ts FILE... [--render N] (renders song N and prints voice stats)
import {Library} from "../../src/library/library";
import {scanFile} from "@psx/scan/files";

const args = process.argv.slice(2);
const ri = args.indexOf("--render");
const renderIdx = ri >= 0 ? Number(args.splice(ri, 2)[1]) : -1;
const files = args.map((p) => {
  const b = Bun.file(p);
  return new File([b], p.replace(/^.*\//, ""));
});
const lib = new Library();
for (const f of files) {
  const t0 = performance.now();
  const r = await scanFile(f, files, () => {});
  lib.add(f.name, r.kind, r, undefined, r.tags);
  console.log(
    `${f.name}: ${r.kind} — ${r.seqs.length} seqs, ${r.banks.length} banks, ${r.vags.length} vags (${((performance.now() - t0) / 1000).toFixed(1)}s)`,
  );
}
for (const b of lib.banks) {
  const progs = b.programs.filter(Boolean).length;
  console.log(
    `  bank #${b.id} ${b.label} [${b.format}${b.tag === undefined ? "" : " tag " + b.tag}] (${b.name}) progs=${progs} vags=${b.vagSizes.length} vb=${b.vbFrom} fit=${b.fit.toFixed(2)}`,
  );
}
lib.songs.forEach((s, i) => {
  const b = lib.bank(s.bankId);
  console.log(
    `  song [${i}] ${s.label}${s.title ? ' "' + s.title + '"' : ""} (${s.name}) ${s.timeline.duration.toFixed(1)}s notes=${s.timeline.notes.length} → ${b?.label ?? "-"}`,
  );
});
if (renderIdx >= 0) {
  const {renderStats} = await import("./probe-render");
  const s = lib.songs[renderIdx];
  const b = lib.bank(s.bankId);
  if (b) renderStats(s.seq, b.bank);
}
