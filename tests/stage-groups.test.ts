import {describe, expect, test} from "bun:test";
import type {SongEntry} from "../src/library/library";
import {stageGroups, stageOrder} from "../src/library/stage-groups";
import {crossing} from "../src/ui/stage-rows";

/** A song used by these stages, each written "name:slot". */
const song = (id: number, ...uses: string[]) =>
  ({
    id,
    uses: uses.map((u) => ({stage: u.split(":")[0], slot: Number(u.split(":")[1])})),
  }) as SongEntry;

describe("stage groups", () => {
  const common = song(1, "a:2", "b:2", "c:2", "d:2");
  const first = song(2, "a:1", "b:1");
  const other = song(3, "c:1", "d:3", "d:1");
  const songs = [common, first, other];

  test("stages with the same songs in the same slots are one group, in slot order", () => {
    const groups = stageGroups(songs);
    expect(groups.map((g) => [g.stages, g.rows.map((r) => [r.slot, r.song.id])])).toEqual([
      [
        ["a", "b"],
        [
          [1, 2],
          [2, 1],
        ],
      ],
      [
        ["c"],
        [
          [1, 3],
          [2, 1],
        ],
      ],
      [
        ["d"],
        [
          [1, 3],
          [2, 1],
          [3, 3],
        ],
      ],
    ]);
  });

  test("a line runs from a song's first row to its last, with a dot on each", () => {
    expect([0, 1, 2, 3, 4].map((row) => crossing([1, 3], row))).toEqual([
      "lane",
      "lane down dot",
      "lane up down",
      "lane up dot",
      "lane",
    ]);
    expect(crossing([2], 2)).toBe("lane");
  });

  test("songs are ordered by where the groups first show them", () => {
    expect(stageOrder(songs).map((s) => s.id)).toEqual([2, 1, 3]);
  });
});
