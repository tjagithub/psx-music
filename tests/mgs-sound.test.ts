import {describe, expect, test} from "bun:test";
import {parseStageFolder, parseStageList, parseSw} from "@psx/formats/mgs-sound";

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
