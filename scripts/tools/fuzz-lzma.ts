// Fuzzes packages/disc/src/lzma.c with clang's sanitizers: bun scripts/tools/fuzz-lzma.ts [DISC.chd...]
import {mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";
import {$} from "bun";
import {Chd, useHunkPool} from "@psx/scan/chd";
import {decodeHunk, FRAME} from "@psx/scan/chd-codecs";

const RUNS = 200_000;
const PER_DISC = 1000;
const fixture = join(import.meta.dir, "../../tests/data/tiny.chd");
const discs = process.argv.length > 2 ? process.argv.slice(2) : [fixture];

/** Each stream as its length, its decoded size, then its bytes. */
const streams: Uint8Array[] = [];
useHunkPool({
  decode(codec, src, size, crc) {
    if (codec === "cdlz" && size < 65536) {
      const at = ((size / FRAME + 7) >> 3) + 2;
      const n = (src[at - 2] << 8) | src[at - 1];
      const head = new Uint8Array(Uint32Array.of(n, (size / FRAME) * 2352).buffer);
      streams.push(head, src.slice(at, at + n));
    }
    return decodeHunk(codec, src, size, crc);
  },
});
for (const path of discs) {
  const chd = await Chd.open(new File([Bun.file(path)], basename(path)));
  const step = Math.max(1, Math.floor(chd.hunks / PER_DISC));
  for (let i = 0; i < chd.hunks; i += step) await chd.hunk(i);
}

const dir = await mkdtemp(join(tmpdir(), "fuzz-"));
await Bun.write(join(dir, "streams"), new Blob(streams as BlobPart[]));
const src = join(import.meta.dir, "fuzz-lzma.c");
await $`clang -O1 -g -fsanitize=address,undefined -fno-sanitize-recover=all -o ${dir}/fuzz ${src}`;
const {exitCode} = await $`${dir}/fuzz ${dir}/streams ${RUNS}`.nothrow();
await rm(dir, {recursive: true});
process.exit(exitCode);
