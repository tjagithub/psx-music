import {expect, test} from "bun:test";
import type {IsoFile} from "@psx/disc/iso9660";
import type {MgsClipHead} from "@psx/formats/mgs";
import {addCalls, type Clip} from "@psx/scan/mgs-voice";
import type {StageCalls} from "@psx/scan/mgs-stages";

const f = {path: "MGS/VOX.DAT", lba: 1000, size: 0} as IsoFile;
const clip = (at: number): Clip => ({
  from: f.lba + at,
  to: f.lba + at + 10,
  head: {lines: [], cues: [], alt: []} as unknown as MgsClipHead,
});

/** Runs addCalls over clips at these offsets and returns each one's set. */
function run(offsets: number[], called: number[], ctx: Parameters<typeof addCalls>[5]) {
  const clips = offsets.map(clip);
  const found = {
    calls: [{freq: 14085, clips: called, intro: []}],
    names: new Map<number, string>(),
  };
  const got = new Map<number, string>();
  addCalls(
    f,
    clips,
    found as never,
    (c) => "n" + c.from,
    (c, part) => got.set(c.from - f.lba, part?.set ?? "?"),
    ctx,
  );
  return got;
}

const stages: StageCalls = {
  order: ["s01a"],
  title: new Map([["s01a", "Cell"]]),
  at: new Map([
    [400, new Set(["s01a"])],
    [450, new Set(["s01a"])],
  ]),
  loose: new Map(),
};

test("a clip takes the first pass that claims it: scene, Briefing, call, stage, Misc", () => {
  const got = run([50, 100, 300, 400, 450, 500], [300], {
    stages,
    scenes: [
      {
        set: "Helipad",
        clips: [
          [50, 60],
          [450, 460],
        ],
      },
    ],
  });
  expect(got.get(50)).toBe("Helipad");
  expect(got.get(100)).toBe("Briefing");
  expect(got.get(300)).toBe("140.85");
  expect(got.get(400)).toBe("Cell");
  expect(got.get(450)).toBe("Helipad");
  expect(got.get(500)).toBe("Misc");
});

test("with no stages or scenes the clips after the first call are Misc", () => {
  const got = run([100, 300, 500], [300], {scenes: []});
  expect(got.get(100)).toBe("Briefing");
  expect(got.get(500)).toBe("Misc");
});
