import {expect, test} from "bun:test";
import {scanFile} from "@psx/scan/files";
import {planScan} from "../src/scan/plan";
import {encodeAdpcm, makeDisc, makeVab, sine} from "./fixtures";

const file = (name: string, size = 10) => new File([new Uint8Array(size)], name);
const big = (name: string) => file(name, 16 << 20);

test("each disc is a job, and small files between discs share one", async () => {
  const files = [
    file("a.seq"),
    file("a.vh"),
    file("a.vb"),
    big("1.bin"),
    big("2.chd"),
    file("b.seq"),
  ];
  const {jobs, loose} = await planScan([...files, file("readme.txt")]);
  const names = jobs.map((j) => j.items.map((i) => j.files[i.file].name));
  expect(names).toEqual([["a.seq", "a.vh"], ["1.bin"], ["2.chd"], ["b.seq"]]);
  expect(loose).toBeNull();
});

test("hidden and system files are not scanned, whatever their size", async () => {
  const {jobs} = await planScan([
    file(".DS_Store"),
    big("._1.chd"),
    file("Thumbs.db"),
    big("1.chd"),
  ]);
  expect(jobs.map((j) => j.items.map((i) => j.files[i.file].name))).toEqual([["1.chd"]]);
});

test("a cancelled disc scan stops with the abort, not a result", async () => {
  const vab = makeVab({0: [{vag: 1}]}, [encodeAdpcm(sine(28 * 200, 56), true)]);
  const f = new File([makeDisc({"BGM.VAB": vab}) as BlobPart], "game.bin");
  const c = new AbortController();
  // The sweep reports progress first, so this aborts between the sweep and the parsing.
  const r = scanFile(f, [f], () => c.abort(), undefined, undefined, c.signal);
  await expect(r).rejects.toHaveProperty("name", "AbortError");
});
