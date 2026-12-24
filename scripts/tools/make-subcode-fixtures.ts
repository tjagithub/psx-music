// Makes tests/data/subcode-*.chd, two blocks with real subcode: bun scripts/tools/make-subcode-fixtures.ts
import {mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {$} from "bun";

// chdman cannot reopen a CHD of one block (8 frames).
const FRAMES = 16;
const out = join(import.meta.dir, "../../tests/data");
const dir = await mkdtemp(join(tmpdir(), "subcode-"));

const frames = new Uint8Array(FRAMES * 2448);
const view = new DataView(frames.buffer);
for (let f = 0; f < FRAMES; f++) {
  for (let i = 0; i < 2352; i += 2)
    view.setInt16(f * 2448 + i, 8000 * Math.sin((f * 588 + (i >> 2)) / 20), true);
  for (let i = 2352; i < 2448; i++) frames[f * 2448 + i] = (f * 31 + i * 7) & 0x40;
}
await Bun.write(join(dir, "disc.bin"), frames);
await Bun.write(
  join(dir, "disc.toc"),
  'CD_DA\n\nTRACK AUDIO RW_RAW\nDATAFILE "disc.bin" 00:00:' + FRAMES + "\n",
);
for (const codec of ["cdlz", "cdzl", "cdfl"])
  await $`chdman createcd -f -i ${dir}/disc.toc -o ${out}/subcode-${codec}.chd -c ${codec}`.quiet();
await rm(dir, {recursive: true});
