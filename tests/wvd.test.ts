import {describe, expect, test} from "bun:test";
import {areaReverb, songBanks, songReverb, wvdBodies} from "@psx/scan/finders/wvd";

const BASE = 0x80010000;
const HEADER = 0x800;
const toBcd = (x: number): number => (Math.floor(x / 10) << 4) | (x % 10);

/** A disc-table entry: BCD minute, second and frame, then the size in bytes. */
function entry(v: DataView, o: number, lba: number, size: number): void {
  const t = lba + 150;
  v.setUint8(o, toBcd(Math.floor(t / 4500)));
  v.setUint8(o + 1, toBcd(Math.floor(t / 75) % 60));
  v.setUint8(o + 2, toBcd(t % 75));
  v.setUint32(o + 4, size, true);
}

const files = [
  {path: "SOUND/SND0020.WVD", offset: 5000 * 2048, size: 1000},
  {path: "SOUND/S_AR020.SEQ", offset: 5001 * 2048, size: 300},
  {path: "SOUND/SND0010.WVD", offset: 5002 * 2048, size: 1200},
  {path: "SOUND/S_AR023.SEQ", offset: 5003 * 2048, size: 400},
];

function exe(): Uint8Array {
  const d = new Uint8Array(HEADER + 0x400);
  const v = new DataView(d.buffer);
  v.setUint32(0x18, BASE, true);
  files.slice(0, 3).forEach((f, i) => entry(v, HEADER + 0x10 + i * 8, f.offset / 2048, f.size));
  // 20 areas of 4 depth bytes, their pointers, then their modes.
  d.fill(0x18, HEADER + 0x100, HEADER + 0x150);
  d[HEADER + 0x100 + 2 * 4 + 3] = 0x28;
  for (let i = 0; i < 20; i++) {
    v.setUint32(HEADER + 0x150 + i * 4, BASE + 0x100 + i * 4, true);
    v.setUint32(HEADER + 0x1a0 + i * 4, i === 10 ? 2 : 1, true);
  }
  return d;
}

describe("Tombi! (.WVD + .SEQ)", () => {
  test("a song pairs with the bank just before it in the program's table", () => {
    expect([...songBanks(exe(), files)]).toEqual([["SOUND/S_AR020.SEQ", "SOUND/SND0020.WVD"]]);
  });

  test("each area has a reverb mode, and each sub-area a depth", () => {
    const r = areaReverb(exe())!;
    expect(songReverb("SOUND/S_AR020.SEQ", r)).toEqual({type: 1, depth: 0x1800});
    expect(songReverb("SOUND/S_AR023.SEQ", r)).toEqual({type: 1, depth: 0x2800});
    expect(songReverb("SOUND/S_AR100.SEQ", r)).toEqual({type: 2, depth: 0x1800});
    expect(songReverb("SCES_013.30", r)).toEqual({type: 1, depth: 0x1800});
  });

  test("the table at the start of a .WVD places each bank's samples before the headers", () => {
    const d = new Uint8Array(0x80);
    const v = new DataView(d.buffer);
    [0xc, 0x14b48, 0x16994, 0xc, 0x13b8c, 0x14b3c].forEach((x, i) => v.setUint32(i * 4, x, true));
    expect(wvdBodies(d)).toEqual([
      [0x18, 0x13b80],
      [0x13b98, 0xfb0],
    ]);
    expect(wvdBodies(new Uint8Array(0x80))).toEqual([]);
  });

  test("a program without the table gives no reverb", () => {
    expect(areaReverb(new Uint8Array(HEADER + 0x400))).toBeNull();
  });
});
