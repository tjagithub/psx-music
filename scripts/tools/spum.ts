// Packs images into one .spum, reads it back and checks the library it gives is the same.
// Usage: bun scripts/tools/spum.ts OUT.spum IMAGE...
import {scanFile} from "@psx/scan/files";
import {readSpum, type SpumSource, writeSpum} from "../../src/export/spum";
import {Library} from "../../src/library/library";

const [out, ...images] = process.argv.slice(2);
if (!out?.endsWith(".spum") || !images.length)
  throw new Error("usage: bun scripts/tools/spum.ts OUT.spum IMAGE...");

const sources: SpumSource[] = [];
for (const path of images) {
  const file = new File([Bun.file(path)], path.replace(/^.*\//u, ""));
  // optilint-disable-next-line await-in-loop -- one disc at a time keeps the drive reading in order
  const {tracks: _, ...found} = await scanFile(file, [file], () => {});
  sources.push({...found, name: file.name});
}

function library(list: SpumSource[]) {
  const lib = new Library();
  for (const s of list) lib.add(s.name, s.kind, s, undefined, s.tags);
  return {songs: lib.songs, banks: lib.banks, vags: lib.vags, sources: lib.sources};
}

const bytes = await Bun.write(out, await writeSpum(sources));
const back = await readSpum(await Bun.file(out).bytes());
const a = library(sources);
const same = Bun.deepEquals(a, library(back));
console.log(
  `${same ? "SAME" : "DIFFERENT"}: ${a.songs.length} songs, ${a.banks.length} banks, ${(bytes / 1e6).toFixed(1)} MB ${out}`,
);
if (!same) process.exitCode = 1;
