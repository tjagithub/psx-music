import {expect, test} from "bun:test";
import {buildTree} from "../src/library/library-tree";
import {Library} from "../src/library/library";

const seq = (note: number) => ({
  resolution: 96,
  tempo: 500000,
  beats: 4,
  byteLength: 8,
  events: [{tick: 0, delta: 0, kind: 0x90, ch: 0, a: note, b: 100}],
});
const song = (stage: string, slot: number, note: number) => ({
  name: stage + slot,
  file: "DATA/SD_" + stage + ".BIN",
  inner: slot,
  offset: slot,
  origin: "d.bin",
  format: "SEQ",
  family: "sony" as const,
  seq: seq(note),
  uses: [{stage, slot, list: "DATA/SD_S*.BIN"}],
});

test("songs of numbered packs make one list, a shared one once", () => {
  const lib = new Library();
  const seqs = [song("S00", 1, 60), song("S01", 1, 60), song("S01", 2, 62)];
  lib.add("d.bin", "disc", {banks: [], seqs, vags: []});
  const {discs} = buildTree(lib, {match: () => true, showShort: true, filtering: false});
  const files = discs[0].dirs.flatMap((d) => d.files);
  expect(files.map((f) => [f.title, f.leaves.length])).toEqual([["SD_S*.BIN", 2]]);
});
