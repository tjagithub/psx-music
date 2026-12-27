import {describe, expect, test} from "bun:test";
import {unLz16} from "@psx/disc/lz16";
import {readCutVb, readPackedPair} from "@psx/scan/finders/sony-packed";
import {memorySource} from "@psx/scan/sources";

const words = (...w: number[]): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(w.flatMap((x) => [x & 0xff, x >> 8]));

/** Packs words with every one a literal, then the end mark. */
function pack(w: number[]): number[] {
  const units = [...w.map((x) => ({x, lit: 1})), {x: 0, lit: 0}];
  const out: number[] = [];
  for (let i = 0; i < units.length; i += 16) {
    const g = units.slice(i, i + 16);
    out.push(
      g.reduce((f, u, k) => f | (u.lit << (15 - k)), 0),
      ...g.map((u) => u.x),
    );
  }
  return out;
}

describe("Hard Edge LZ", () => {
  test("copies runs of words, also over themselves", () => {
    const d = words(0xc000, 0x4241, 0x4443, 0x0021, 0);
    const r = unLz16(d, 10);
    expect(String.fromCharCode(...r!.data)).toBe("ABCDABCDAB");
    expect(r!.used).toBe(10);
  });

  test("refuses a wrong size, a copy from before the start and cut data", () => {
    const d = words(0xc000, 0x4241, 0x4443, 0x0021, 0);
    expect(unLz16(d, 8)).toBeNull();
    expect(unLz16(d, 12)).toBeNull();
    expect(unLz16(words(0x8000, 1, 0x0020, 0), 6)).toBeNull();
    expect(unLz16(d.subarray(0, 8), 10)).toBeNull();
  });

  test("splits a pack into its VH and SEQ", async () => {
    const files = [2, 0, 12, 0, 20, 0, 0x4270, 0x5641, 7, 0, 0x5170, 0x5345];
    const d = words(files.length * 2, 0, ...pack(files));
    const p = await readPackedPair(memorySource(d), 18);
    expect(String.fromCharCode(...p!.vh.subarray(0, 4))).toBe("pBAV");
    expect(String.fromCharCode(...p!.seq)).toBe("pQES");
    expect(p!.end).toBe(d.length);
    expect(p!.vbAt).toBeUndefined();
    expect(await readPackedPair(memorySource(d), 10)).toBeNull();
  });

  test("reads the offset of a VB that comes after the pack", async () => {
    const files = [2, 0, 12, 0, 20, 0, 0x4270, 0x5641, 7, 0, 0x5170, 0x5345];
    const d = words(2, 0, 12, 0, 70, 0, files.length * 2, 0, ...pack(files));
    expect((await readPackedPair(memorySource(d), 30))!.vbAt).toBe(70);
  });

  test("joins a VB that is cut at 100,000 bytes and goes on at the next sector", async () => {
    const d = new Uint8Array(110_000);
    d.fill(1, 1000, 101_000);
    d.fill(2, 102_400);
    const vb = await readCutVb(memorySource(d), 1000, 100_050);
    expect(vb.length).toBe(100_050);
    expect(vb.indexOf(0)).toBe(-1);
    expect(vb.indexOf(2)).toBe(100_000);
    expect((await readCutVb(memorySource(d), 1000, 500)).length).toBe(500);
  });
});
