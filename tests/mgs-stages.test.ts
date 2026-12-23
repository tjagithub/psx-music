import {expect, test} from "bun:test";
import type {IsoFile} from "@psx/disc/iso9660";
import {stageCalls, stageSet} from "@psx/scan/mgs-stages";

const SECTOR = 2048;
const int = (v: number): number[] => [0x0a, v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const play = (a: number, b: number): number[] => [...int(a), ...int(b)];
const ascii = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));

/** A STAGE.DIR at lba 10: one sector of header, then a sector a stage script. */
function image(stages: [string, number[]][]) {
  const d = new Uint8Array((1 + stages.length) * SECTOR);
  const v = new DataView(d.buffer);
  v.setUint32(0, 4 + 12 * stages.length, true);
  stages.forEach(([name, code], i) => {
    d.set(ascii(name), 4 + i * 12);
    v.setUint32(4 + i * 12 + 8, 1 + i, true);
    d.set(code, (1 + i) * SECTOR);
  });
  const files = [{path: "MGS/STAGE.DIR", lba: 10, size: d.length}] as IsoFile[];
  return {
    files,
    read: async (lba: number, n: number) => d.slice((lba - 10) * SECTOR, (lba - 10 + n) * SECTOR),
  };
}

const pairs = new Map([
  [100, 110],
  [200, 210],
  [300, 310],
  [400, 410],
]);

test("a stage script gives its title and the clips it plays", async () => {
  const {files, read} = image([
    ["s01a", [...ascii("- HELIPORT -\0"), ...ascii("- Heliport -\0"), ...play(100, 110)]],
    ["s02a", [...play(100, 110), ...int(200), ...int(999)]],
    ["s03a", [...ascii("no title here")]],
  ]);
  const s = (await stageCalls(read, files, pairs))!;
  expect(s.order).toEqual(["s01a", "s02a", "s03a"]);
  expect(s.title.get("s01a")).toBe("Heliport");
  expect(s.title.has("s03a")).toBe(false);
  expect([...s.at.get(100)!]).toEqual(["s01a", "s02a"]);
  expect(s.at.has(200)).toBe(false);
  expect([...s.loose.get(200)!]).toEqual(["s02a"]);
});

test("no STAGE.DIR means no stage calls", async () => {
  expect(await stageCalls(async () => new Uint8Array(), [], pairs)).toBeUndefined();
});

test("a clip takes its first stage's title; shared or unplayed clips are Misc", async () => {
  const play4 = (n: string) => [...ascii("- " + n + " -\0"), ...play(100, 110)];
  const {files, read} = image([
    ["s01a", play4("Alpha")],
    ["s02a", [...play4("Beta"), ...play(200, 210)]],
    ["s03a", play4("Gamma")],
    ["s04a", play4("Delta")],
  ]);
  const s = (await stageCalls(read, files, pairs))!;
  expect(stageSet(s, 100)).toMatchObject({set: "Misc", bare: "set"});
  expect(stageSet(s, 200)).toMatchObject({set: "Beta", rank: 1});
  expect(stageSet(s, 200).call).toBeUndefined();
  expect(stageSet(s, 300)).toMatchObject({set: "Misc", bare: "set"});
});

test("a few stages share a clip: the first's title is the set, all are the call", async () => {
  const play4 = (n: string) => [...ascii("- " + n + " -\0"), ...play(300, 310)];
  const {files, read} = image([
    ["s01a", play4("Alpha")],
    ["s02a", play4("Beta")],
  ]);
  const s = (await stageCalls(read, files, pairs))!;
  expect(stageSet(s, 300)).toMatchObject({set: "Alpha", call: "Alpha / Beta", rank: 0});
});
