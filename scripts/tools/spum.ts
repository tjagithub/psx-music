// Packs images into one .spum, reads it back and checks that the library it gives is the same and
// that the first songs of every bank format sound the same.
// Usage: bun scripts/tools/spum.ts OUT.spum IMAGE...
import {scanFile} from "@psx/scan/files";
import {readSpum, type SpumSource, writeSpum} from "../../src/export/spum";
import {renderSong} from "../../src/export/render";
import {Library} from "../../src/library/library";

const [out, ...images] = process.argv.slice(2);
if (!out?.endsWith(".spum") || images.length === 0)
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

const SONGS = 3;
const SECONDS = 20;

type Side = ReturnType<typeof library>;

/** A hash of a song's sound with the bank the library picked, and its peak level. */
async function sound(lib: Side, i: number): Promise<[hash: string, peak: number]> {
  const {seq, bankId} = lib.songs[i];
  const bank = lib.banks.find((x) => x.id === bankId);
  if (!bank) return ["no bank", 0];
  const {type = 3, depth = 0x3000} = seq.reverb ?? {};
  const {L, R} = await renderSong(seq, bank.bank, {reverbType: type, reverbDepth: depth}, SECONDS);
  const peak = L.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
  return [`${Bun.hash(new Uint8Array(L.buffer))} ${Bun.hash(new Uint8Array(R.buffer))}`, peak];
}

/** Renders the first songs of each bank format from both sides; false when any differ. */
async function sameSound(x: Side, y: Side): Promise<boolean> {
  const done = new Map<string, number>();
  let ok = true;
  for (const [i, s] of x.songs.entries()) {
    const format = x.banks.find((b) => b.id === s.bankId)?.format;
    if (!format || (done.get(format) ?? 0) >= SONGS) continue;
    // optilint-disable-next-line await-in-loop -- renders use the whole CPU, one at a time
    const [[h, peak], [g]] = [await sound(x, i), await sound(y, i)];
    // a silent render proves nothing
    if (!peak) continue;
    done.set(format, (done.get(format) ?? 0) + 1);
    if (h !== g) ok = false;
    console.log(
      `  ${h === g ? "same sound" : "DIFFERENT SOUND"}: ${format}, ${s.label}, peak ${peak.toFixed(2)}`,
    );
  }
  return ok;
}

const bytes = await Bun.write(out, await writeSpum(sources));
const back = await readSpum(await Bun.file(out).bytes());
const a = library(sources);
const b = library(back);
const same = Bun.deepEquals(a, b);
console.log(
  `${same ? "SAME" : "DIFFERENT"}: ${a.songs.length} songs, ${a.banks.length} banks, ${(bytes / 1e6).toFixed(1)} MB ${out}`,
);
if (!(await sameSound(a, b)) || !same) process.exitCode = 1;
