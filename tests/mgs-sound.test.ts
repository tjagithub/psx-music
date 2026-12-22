import {describe, expect, test} from "bun:test";
import {parseSeEffects} from "@psx/formats/mgs-song";
import {GLIDE, NOTE_ON} from "@psx/formats/seq";
import {parseStageFolder, parseSe, parseStageList, parseSw, silent} from "@psx/formats/mgs-sound";

const le = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
const be = (n: number) => [...le(n)].reverse();
const text = (s: string, n: number) => Array.from({length: n}, (_, i) => s.charCodeAt(i) || 0);
const zeros = (n: number) => Array.from({length: n}, () => 0);

describe("STAGE.DIR", () => {
  test("lists folders", () => {
    const d = new Uint8Array([...le(12), ...text("init", 8), ...le(3)]);
    expect(parseStageList(d)).toEqual([{name: "init", offset: 3 * 2048}]);
  });

  test("places files after the table, counting the packed c files once", () => {
    const d = new Uint8Array(2048);
    const entry = (id: number, kind: string, size: number) => [
      id,
      0,
      ...text(kind, 2),
      ...le(size),
    ];
    d.set([
      1,
      0,
      9,
      0,
      // the second entry has id 0, which does not end the table
      ...entry(1, "sb", 3000),
      ...entry(0, "nd", 10),
      ...entry(2, "ck", 0),
      0,
      0,
      0x63,
      0xff,
      ...le(100),
      ...entry(3, "sw", 5000),
    ]);
    const files = parseStageFolder(d, 2048);
    expect(files.map((f) => [f.kind, f.offset])).toEqual([
      ["sb", 4096],
      ["nd", 8192],
      ["sw", 12288],
    ]);
  });
});

describe(".sw wave bank", () => {
  const bank = (second: number) =>
    new Uint8Array([
      ...be(0x800),
      ...be(32),
      ...zeros(8),
      ...le(0x40000),
      ...zeros(12),
      ...le(second),
      ...zeros(12),
      ...be(0x40000),
      ...be(64),
      ...zeros(72),
    ]);

  test("turns SPU addresses into body offsets", () => {
    const w = parseSw(bank(0x40020))!;
    expect(w.first).toBe(128);
    expect(w.entries.map((e) => e.offset)).toEqual([0, 32]);
    expect(w.body.length).toBe(64);
  });

  test("rejects an address outside the body", () => {
    expect(parseSw(bank(0x50000))).toBeNull();
  });
});

test("decodes the driver's instrument record", () => {
  const params = [0, 0, 0, 0x7f, 0, 0, 0, 0x0f, 0, 0x19, 10, 0];
  const d = new Uint8Array(64);
  d.set([...be(0), ...be(16), ...zeros(8), ...le(0), ...params, ...be(0), ...be(16)]);
  const [inst] = parseSw(d)!.entries;
  expect(inst).toMatchObject({adsr1: 0x00ff, adsr2: 0x5fc6, pan: 64, vol: 127, center: 48});
  // the driver plays 44100 Hz at note 47.21
  expect(inst.center - inst.shift / 128).toBeCloseTo(47.21, 2);
});

test("knows a placeholder sample by its empty blocks", () => {
  const d = new Uint8Array(48);
  // filler after the end flag does not count
  d[17] = 5;
  d.fill(0x77, 34);
  expect(silent(d)).toBe(true);
  d[20] = 1;
  expect(silent(d)).toBe(false);
});

test("reads each effect's track from the table", () => {
  const d = new Uint8Array(0x900);
  d.set([80, 1, 1, 0, 0, 0, 0, 0, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff], 0);
  d.set([0, 0, 192, 0xd2, 0x70, 99, 20, 40, 0, 0, 0, 0xff], 0x800);
  const [first, second] = parseSeEffects(d);
  expect(first?.events.some((e) => e.kind === NOTE_ON && e.a === 40)).toBe(true);
  expect(second).toBeNull();
});

test("an E5 slide starts the note low and glides back to it", () => {
  const d = new Uint8Array(0x900);
  d.set([80, 1, 1, 0, 0, 0, 0, 0], 0);
  d.set([0, 0, 192, 0xd2, 12, 10, 2, 0xe5, 0x70, 99, 20, 40, 0, 0, 0, 0xff], 0x800);
  const events = parseSeEffects(d)[0]!.events;
  expect(events.find((e) => e.kind === NOTE_ON)?.a).toBe(28);
  expect(events.find((e) => e.kind === GLIDE)?.a).toBe(12);
});

test("collects the notes effects play per instrument", () => {
  const d = new Uint8Array(0x800 + 24);
  d.set([0, 0, 192, 0xd2, 0x70, 99, 80, 23, 0, 0, 0, 0xfe], 0x800);
  d.set([0x70, 99, 80, 0x49, 0, 0, 0, 0xff, 0x70, 99, 80, 30], 0x80c);
  const played = new Map<number, number[]>();
  parseSe(d, played);
  // the drum note needs no program; a note after the block end has none
  expect([...played]).toEqual([
    [192, [23]],
    [0x4f, [36]],
  ]);
});
