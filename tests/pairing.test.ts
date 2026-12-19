import {expect, test} from "bun:test";
import {NOTE_ON, type Sequence} from "@psx/formats/seq";
import {type BankCand, pairAll, type SongCand} from "../src/library/pairing";

const events = [5, 60].map((a) => ({kind: NOTE_ON, ch: 0, a, b: 100}));
const seq = {events} as unknown as Sequence;
const song = (origin: string, file: string): SongCand => ({
  origin,
  file,
  offset: 0,
  family: "sony",
  seq,
});
const bank = (origin: string, file: string, max: number): BankCand => ({
  origin,
  file,
  offset: 0,
  family: "sony",
  programs: [{tones: [{min: 0, max}]}] as unknown as BankCand["programs"],
  fit: 1,
});

test("a song keeps to its own disc, even when another disc's bank scores higher", () => {
  const banks = [bank("other.bin", "MUSIC.DAT", 127), bank("own.bin", "SFX.DAT", 10)];
  expect(pairAll([song("own.bin", "MUSIC.DAT")], banks)).toEqual([1]);
});

test("a loose song takes a loose bank when its own file has none", () => {
  expect(pairAll([song("tune.seq", "tune.seq")], [bank("tune.vh", "tune.vh", 127)])).toEqual([0]);
});
