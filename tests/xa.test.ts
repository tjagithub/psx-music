import {describe, expect, test} from "bun:test";
import {XaDecoder, xaFormat, xaSamples} from "@psx/disc/xa";
import {findXa, readXa} from "@psx/scan/xa-scan";

const RAW = 2352;

/** A Mode 2 Form 2 audio sector: every sound group uses param, every sample byte is fill. */
function sector(
  fileNo: number,
  channel: number,
  coding: number,
  param: number,
  fill: number,
  eof = false,
  submode = 0x64,
): Uint8Array {
  const s = new Uint8Array(RAW);
  s.fill(0xff, 1, 11);
  s[15] = 2;
  s.set([fileNo, channel, submode | (eof ? 0x80 : 0), coding], 16);
  s.set([fileNo, channel, submode | (eof ? 0x80 : 0), coding], 20);
  for (let p = 0; p < 18; p++) {
    const o = 24 + p * 128;
    s.fill(param, o, o + 16);
    s.fill(fill, o + 16, o + 128);
  }
  return s;
}

/** An STR video sector: the first chunk of frame n. */
function video(n: number): Uint8Array {
  const s = new Uint8Array(RAW);
  s.fill(0xff, 1, 11);
  s[15] = 2;
  s.set([1, 1, 0x48, 0], 16);
  s.set([0x60, 0x01, 0x01, 0x80, 0, 0, 1, 0, n & 0xff, n >> 8, 0, 0], 24);
  return s;
}

describe("XA-ADPCM", () => {
  test("decodes stereo 4-bit: even units go left, odd units right", () => {
    const dec = new XaDecoder(xaFormat(1));
    const out = new Int16Array(xaSamples(dec.fmt) * 2);
    expect(dec.sector(sector(1, 0, 1, 0x00, 0x71), 0, out, 0)).toBe(2016);
    expect([out[0], out[1], out[4030], out[4031]]).toEqual([1 << 12, 7 << 12, 1 << 12, 7 << 12]);
  });

  test("applies the prediction filters and doubles mono into both channels", () => {
    const dec = new XaDecoder(xaFormat(0));
    expect(dec.fmt).toEqual({stereo: false, rate: 37800, bits8: false});
    const out = new Int16Array(4032 * 2);
    dec.sector(sector(1, 0, 0, 0x1c, 0x11), 0, out, 0);
    expect([...out.subarray(0, 8)]).toEqual([1, 1, 2, 2, 3, 3, 4, 4]);
  });

  test("finds interleaved streams, cuts at end-of-file flags and skips short clips", async () => {
    const secs: Uint8Array[] = [];
    for (let i = 0; i < 220; i++) {
      secs.push(sector(1, 0, 1, 0x00, 0x22, i === 219));
      if (i < 200) secs.push(sector(1, 1, 1, 0x00, 0x33, i === 199));
      if (i < 20) secs.push(sector(1, 2, 1, 0x00, 0x44));
    }
    const img = new Uint8Array(secs.length * RAW);
    for (const [i, s] of secs.entries()) img.set(s, i * RAW);
    const blob = new File([img as BlobPart], "disc.bin");
    const raw = async (lba: number, n: number) => img.slice(lba * RAW, (lba + n) * RAW);
    const t = await findXa(
      raw,
      [{path: "BGM.XA", lba: 0, size: secs.length * 2048} as never],
      blob,
      "disc.bin",
      false,
    );
    expect(t.map((x) => [x.name, x.sectors, x.rate, Math.round(x.duration * 10) / 10])).toEqual([
      ["Channel 0", 220, 37800, 11.7],
      ["Channel 1", 200, 37800, 10.7],
    ]);
    const pcm = await readXa(t[1]);
    const s = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length / 2);
    expect(s.length).toBe(200 * 2016 * 2);
    expect([s[0], s[1], s[s.length - 1]]).toEqual([3 << 12, 3 << 12, 3 << 12]);
  });

  test("skips Form 1 filler flagged as audio and splits a channel where it jumps ahead", async () => {
    const empty = new Uint8Array(RAW);
    const secs: Uint8Array[] = [];
    const piece = (fill: number) => {
      for (let i = 0; i < 200; i++)
        secs.push(
          sector(1, 0, 1, 0, fill),
          sector(255, 1, 0, 0x0c, 0x5a, false, 0x04),
          ...Array(6).fill(empty),
        );
    };
    piece(0x11);
    for (let i = 0; i < 500; i++) secs.push(empty);
    piece(0x22);
    const img = new Uint8Array(secs.length * RAW);
    for (const [i, s] of secs.entries()) img.set(s, i * RAW);
    const raw = async (lba: number, n: number) => img.slice(lba * RAW, (lba + n) * RAW);
    const blob = new File([img as BlobPart], "disc.bin");
    const t = await findXa(
      raw,
      [{path: "HILL", lba: 0, size: secs.length * 2048} as never],
      blob,
      "disc.bin",
      false,
    );
    expect(t.map((x) => [x.name, x.sectors, x.xa?.fileNo])).toEqual([
      ["Channel 0 · 1", 200, 1],
      ["Channel 0 · 2", 200, 1],
    ]);
    const first = await readXa(t[0]);
    expect(first.length).toBe(200 * 2016 * 4);
  });

  test("keeps a movie's only soundtrack when it is short, as for a company logo", async () => {
    const secs: Uint8Array[] = [];
    for (let i = 0; i < 60; i++) secs.push(video(i + 1), sector(1, 1, 1, 0, 0x11));
    const img = new Uint8Array(secs.length * RAW);
    for (const [i, s] of secs.entries()) img.set(s, i * RAW);
    const raw = async (lba: number, n: number) => img.slice(lba * RAW, (lba + n) * RAW);
    const blob = new File([img as BlobPart], "disc.bin");
    const file = {path: "LOGO.STR", lba: 0, size: secs.length * 2048} as never;
    const t = await findXa(raw, [file], blob, "disc.bin", false);
    expect(t.map((x) => [x.name, x.sectors])).toEqual([["LOGO.STR", 60]]);
  });

  test("splits movies packed in one file where the video frames count from 1 again", async () => {
    const secs: Uint8Array[] = [];
    for (const fill of [0x11, 0x22])
      for (let i = 0; i < 200; i++) secs.push(video(i + 1), sector(1, 1, 1, 0, fill));
    const img = new Uint8Array(secs.length * RAW);
    for (const [i, s] of secs.entries()) img.set(s, i * RAW);
    const raw = async (lba: number, n: number) => img.slice(lba * RAW, (lba + n) * RAW);
    const blob = new File([img as BlobPart], "disc.bin");
    const t = await findXa(
      raw,
      [{path: "ZMOVIE.STR", lba: 0, size: secs.length * 2048} as never],
      blob,
      "disc.bin",
      false,
    );
    expect(t.map((x) => [x.name, x.sectors])).toEqual([
      ["Channel 1 · 1", 200],
      ["Channel 1 · 2", 200],
    ]);
    const pcm = await readXa(t[1]);
    const s = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length / 2);
    expect([s.length, s[0], s[s.length - 1]]).toEqual([200 * 2016 * 2, 2 << 12, 2 << 12]);
  });
});
