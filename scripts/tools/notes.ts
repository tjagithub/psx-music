// Writes a song's notes as text. Without OFFSET it lists the disc's songs.
// Usage: bun scripts/tools/notes.ts IMAGE [OFFSET [FIRST:LEN,LEN...]]   (quarters; last LEN repeats)
import {meterOf} from "@psx/formats/meter";
import {scanFile} from "@psx/scan/files";
import {gridOf, transcript} from "../../src/export/transcript";

const [image, offset, custom] = process.argv.slice(2);
const file = new File([Bun.file(image)], "disc.bin");
const found = await scanFile(file, [file], () => {});
const song = found.seqs.find((s) => s.offset === Number(offset));
if (!song) {
  for (const s of found.seqs) console.log([s.offset, s.file, s.format].join("\t"));
  process.exit(offset ? 1 : 0);
}
const q = song.seq.resolution;
const title = song.file + " @ " + song.offset;
const [first, lengths] = custom?.split(":") ?? [];
const grid = custom
  ? {title, first: Number(first) * q, bars: lengths.split(",").map((n) => Number(n) * q), beat: q}
  : gridOf(title, meterOf(song.seq));
console.log(transcript(song.seq, grid));
