// Prints a hash of everything the app derives from a disc image, to check a refactor changed nothing.
// Usage: bun scripts/tools/snapshot.ts IMAGE [SECONDS] > before.txt
import {buildTimeline} from "@psx/formats/timeline";
import {meterOf} from "@psx/formats/meter";
import {guessTracks} from "@psx/scan/cd-guess";
import {scanFile} from "@psx/scan/files";
import {readVox} from "@psx/scan/mgs-voice";
import {readXa} from "@psx/scan/xa-scan";
import {seqToMidi} from "../../src/export/midi";
import {renderSong} from "../../src/export/render";
import {bankToSf2} from "../../src/export/sf2";
import {gridOf, transcript} from "../../src/export/transcript";
import {bankSongs, noteShare, padSections, songNotes} from "../../src/library/bank-board";
import {Library} from "../../src/library/library";
import {playedKeys, songBank} from "../../src/player/song-bank";
import {decodeMgs} from "../../src/scan/mgs-decode";
import {buildTree} from "../../src/ui/library-tree";

/** JSON with byte and number arrays folded to a hash, and maps and sets listed. */
const plain = (_: string, v: unknown): unknown => {
  if (ArrayBuffer.isView(v)) return "bin:" + Bun.hash(v as Uint8Array);
  if (v instanceof Map || v instanceof Set) return [...v];
  return v instanceof Blob ? "blob" : v;
};
const out = (key: string, v: unknown) =>
  console.log(key + "\t" + Bun.hash(JSON.stringify(v, plain) ?? "-"));
const attempt = async (key: string, f: () => unknown) => {
  try {
    out(key, await f());
  } catch (e) {
    console.log(key + "\terror " + String(e).slice(0, 120));
  }
};

const [image, seconds = "8"] = process.argv.slice(2);
const file = new File([Bun.file(image)], "disc.bin");
const found = await scanFile(file, [file], () => {});
found.banks.forEach((b, i) => out("bank " + i + " " + b.name, b));
found.seqs.forEach((s, i) => out("seq " + i + " " + s.name, s));
found.vags.forEach((v, i) => out("vag " + i + " " + v.name, v));
(found.tracks ?? []).forEach((t, i) => out("track " + i + " " + t.name, t));

const lib = new Library();
lib.add("disc.bin", found.kind, found, undefined, found.tags);
for (const [n, list] of Object.entries({songs: lib.songs, banks: lib.banks, vags: lib.vags}))
  list.forEach((e, i) => out(n + " " + i + " " + e.label, e));
out("sources", lib.sources);
for (const showShort of [false, true])
  out("tree " + showShort, buildTree(lib, {match: () => true, showShort, filtering: false}));
out("bankSongs", bankSongs(lib.songs));

// every song is exported; audio is rendered for an even spread of them
const step = Math.max(1, Math.floor(lib.songs.length / 40));
for (const [i, s] of lib.songs.entries()) {
  await attempt("midi " + i, () => seqToMidi(s.seq));
  await attempt("text " + i, () => transcript(s.seq, gridOf(s.label, meterOf(s.seq))));
  await attempt("timeline " + i, () => buildTimeline(s.seq, 3, 4));
  const bank = lib.bank(s.bankId);
  if (!bank) continue;
  const notes = songNotes(s);
  out("board " + i, [padSections(s, lib.banks), noteShare(notes, bank.programs), notes]);
  out("keys " + i, playedKeys([{notes: s.timeline.notes, instruments: s.seq.instruments}]));
  if (i % step) continue;
  const own = s.seq.instruments ? songBank(bank.bank, s.seq.instruments) : bank.bank;
  await attempt("render " + i, () => renderSong(s.seq, own, {reverbType: 3}, Number(seconds)));
}
for (const [i, b] of lib.banks.slice(0, 30).entries())
  await attempt("sf2 " + i, () => bankToSf2(b.bank));

for (const vox of [false, true]) {
  const picks = (found.tracks ?? []).filter((t) => (vox ? t.vox : t.xa)).slice(0, 6);
  for (const [i, t] of picks.entries())
    await attempt((vox ? "vox " : "xa ") + i, async () => {
      if (!vox) return readXa(t);
      const v = await readVox(t);
      return decodeMgs(v.channels, v.parts);
    });
}
await attempt("cd guess", () => guessTracks(file, file.name));
