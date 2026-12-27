import {expect, test} from "bun:test";
import {scanFile} from "@psx/scan/files";
import {packReads} from "@psx/scan/finders/hard-edge";
import {encodeAdpcm, makeDisc, makeSeq, makeVab, sine} from "./fixtures";

const vags = [40, 56, 30].map((p, i) => encodeAdpcm(sine(28 * (60 + i * 30), p)));
const vab = makeVab({0: [{vag: 1}], 1: [{vag: 2}], 2: [{vag: 3}]}, vags);
const vhLen = 32 + 2048 + 3 * 512 + 512;
const vh = vab.subarray(0, vhLen);
const vb = vab.subarray(vhLen);
const seq = makeSeq([
  0x00, 0xc0, 1, 0x00, 0x90, 60, 100, 0x83, 0x60, 0x80, 60, 0, 0x00, 0xff, 0x2f,
]);

const u32s = (...w: number[]): Uint8Array => new Uint8Array(Uint32Array.from(w).buffer);
function join(size: number, parts: [number, Uint8Array][]): Uint8Array {
  const out = new Uint8Array(size);
  for (const [at, d] of parts) out.set(d, at);
  return out;
}
const scan = (files: Record<string, Uint8Array>) => {
  const f = new File([makeDisc(files) as BlobPart], "disc.iso");
  return scanFile(f, [f], () => {});
};

/** The VH as the game packs it: the size, then words that are all literals. */
function packed(end: boolean): Uint8Array {
  const words = [...new Uint16Array(vh.slice().buffer)];
  const out: number[] = [vh.length & 0xffff, vh.length >>> 16];
  for (let i = 0; i < words.length; i += 16) out.push(0xffff, ...words.slice(i, i + 16));
  const left = words.length % 16;
  if (end) {
    if (left) out[out.length - left - 1] = (0xffff << (16 - left)) & 0xffff;
    else out.push(0);
    out.push(0);
  }
  return new Uint8Array(Uint16Array.from(out).buffer);
}

test("reads the sector and size that a room's code loads", () => {
  const small = [0x244402f9, 0, 0x240500a0];
  const large = [0x00402021, 0x3c050002, 0x34a5ca20];
  const tooFar = [0x24440001, ...Array.from({length: 20}, () => 0), 0x24051234];
  const code = u32s(...small, ...large, ...tooFar);
  expect([...packReads(code)]).toEqual([
    [0xa0, [{sector: 0x2f9, at: 8}]],
    [0x2ca20, [{sector: 0, at: 20}]],
  ]);
});

test("gives a room's bank the samples its code reads, and its songs that bank", async () => {
  const code = u32s(0x24440003, 0, 0x34050000 | vb.length);
  const room = join(0x8000, [
    [0, code],
    [0x1000, vh],
    [0x1000 + vhLen, seq],
  ]);
  const r = await scan({
    "RM_PACK.BIN": room,
    "ROOM_VB.BIN": join(0x10000, [[0x1800, vb]]),
    "MDL_PACK.BIN": new Uint8Array(0x4000),
  });
  expect(r.banks.map((b) => [b.vbFrom, b.fit])).toEqual([["SOUND/ROOM_VB.BIN@0x1800", 1]]);
  expect(r.banks[0].vb).toEqual(vb.slice());
  expect(r.seqs.map((s) => s.tag)).toEqual([r.banks[0].tag]);
  expect(r.banks[0].tag).toBe(r.seqs[0].offset);
});

test.each([true, false])("reads a demo scene's box, with an end mark: %p", async (end) => {
  const p = packed(end);
  const at = 16 + vb.length;
  const box = u32s(3, 16, at, at + p.length);
  const d = join(0x8000, [
    [0x800, box],
    [0x810, vb],
    [0x800 + at, p],
    [0x800 + at + p.length, seq],
  ]);
  const r = await scan({"DEMOPACK.BIN": d});
  expect(r.banks.map((b) => b.fit)).toEqual([1]);
  expect(r.banks[0].vb).toEqual(vb.slice());
  expect(r.seqs.map((s) => s.tag)).toEqual([r.banks[0].tag]);
  expect(r.banks[0].tag).toBe(r.seqs[0].offset);
});
