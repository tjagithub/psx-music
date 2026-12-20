import {describe, expect, test} from "bun:test";
import {foldBanks} from "../src/library/bank-fold";
import type {BankEntry} from "../src/library/library";

/** A bank with one program per [program number, sample byte], its samples laid out in order. */
const bank = (id: number, progs: [index: number, byte: number][], origin = "a.bin") => {
  const programs: unknown[] = [];
  progs.forEach(([index], i) => {
    programs[index] = {index, tones: [{vag: i + 1, prog: index, loop: i * 16 + 8}]};
  });
  return {
    id,
    origin,
    mvol: 127,
    programs: Array.from(programs, (p) => p ?? null),
    vagOffsets: [0, ...progs.map((_, i) => i * 16)],
    vagSizes: [0, ...progs.map(() => 16)],
    vb: Uint8Array.from(progs.flatMap(([, byte]) => Array.from({length: 16}, () => byte))),
  } as BankEntry;
};
const folded = (banks: BankEntry[]) =>
  [...foldBanks(banks)].map(([host, list]) => [host, ...list.map((b) => b.id)]);

describe("bank folding", () => {
  test("folds a bank into one that has all its programs, wherever the samples sit", () => {
    const small = bank(1, [[5, 2]]);
    const big = bank(2, [
      [0, 1],
      [5, 2],
    ]);
    expect(folded([small, big])).toEqual([[2, 1]]);
  });

  test("keeps a bank apart when a program has another sample or number", () => {
    const big = bank(1, [
      [0, 1],
      [5, 2],
    ]);
    expect(folded([big, bank(2, [[5, 3]]), bank(3, [[4, 2]])])).toEqual([[1], [2], [3]]);
  });

  test("hosts equal banks on the first, and never across discs", () => {
    const equal = [bank(1, [[0, 1]]), bank(2, [[0, 1]]), bank(3, [[0, 1]], "b.bin")];
    expect(folded(equal)).toEqual([[1, 2], [3]]);
    expect(folded([bank(4, []), bank(5, [[0, 1]])])).toEqual([[5], [4]]);
  });
});
