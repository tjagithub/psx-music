import {expect, test} from "bun:test";
import type {TrackEntry} from "../src/library/library";
import {around, buildLayout, setOf, sliceOf} from "../src/library/sunburst-data";

const t = (id: number, from: number, set: string, call?: string): TrackEntry =>
  ({
    id,
    origin: "d",
    name: "c" + id,
    duration: 2,
    part: {set, call, name: "n" + id},
    vox: {path: "A/VOX.DAT", from, to: from + 10, channels: 1, file: {lba: 1000, sectors: 500}},
  }) as TrackEntry;

test("the layout places clips by sector from the file start, merging twins", () => {
  const all = [t(1, 1100, "Briefing"), t(2, 1020, "140.85", "x"), t(3, 1020, "141.12", "y")];
  const l = buildLayout(all, all[0])!;
  expect(l.sectors).toBe(500);
  expect(l.slices.map((s) => [s.at, s.end])).toEqual([
    [20, 30],
    [100, 110],
  ]);
  expect(l.slices[0].tracks.length).toBe(2);
  expect(l.sets).toEqual(["140.85", "Briefing"]);
  expect(setOf(sliceOf(l, all[0])!)).toBe("Briefing");
  expect(around(l, l.slices[1], 1)).toEqual([20, 110]);
});
