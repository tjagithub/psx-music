// Counts KDT1 controllers by song, with their value ranges and NRPNs. Usage: bun kdt-ccs.ts IMAGE
import {scanFile} from "@psx/scan/files";

const file = new File([Bun.file(process.argv[2])], "disc.chd");
const {seqs} = await scanFile(file, [file], () => {});
const songs = new Map<string, Set<string>>();
const values = new Map<string, Map<number, number>>();
for (const s of seqs) {
  for (const e of s.seq.events) {
    if (e.kind !== 2) continue;
    const key = "cc" + e.a;
    songs.set(key, (songs.get(key) ?? new Set()).add(s.name));
    const v = values.get(key) ?? new Map<number, number>();
    values.set(key, v.set(e.b, (v.get(e.b) ?? 0) + 1));
  }
}
console.log("songs", seqs.length, "families", new Set(seqs.map((s) => s.family)));
for (const [k, v] of [...values].sort()) {
  const top = [...v]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([x, n]) => x + "x" + n);
  console.log(
    k,
    "songs",
    songs.get(k)?.size,
    "times",
    [...v.values()].reduce((a, b) => a + b, 0),
    top.join(" "),
  );
}
