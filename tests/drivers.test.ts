import {describe, expect, test} from "bun:test";
import {parseSmds, parseWds} from "../src/formats/fft";
import {LOOP_END, LOOP_START, NOTE_ON} from "../src/formats/seq";
import {Library} from "../src/library/library";
import {overrideAdsr} from "../src/player/sequencer";
import {scanFile} from "../src/scan/files";
import {encodeAdpcm, makeVab, sine} from "./fixtures";

const file = (d: Uint8Array, name: string) => new File([d as BlobPart], name);
const s1 = encodeAdpcm(sine(28 * 200, 56));
const s2 = encodeAdpcm(sine(28 * 120, 40));

/** Smds with two looping tracks: one 96-tick note and one 144-tick note (LCM 288). */
function makeSmds(
  wdsId: number,
  tracks = [
    [0x91, 100, 3, 0x90],
    [0x91, 100, 2, 0x90],
  ],
): Uint8Array {
  const tp = 0x22 + tracks.length * 2;
  const pp = tp + 4;
  const body: number[] = [];
  const ptrs = tracks.map((t) => {
    const p = pp + body.length;
    body.push(...t);
    return p;
  });
  const d = new Uint8Array(pp + body.length);
  const v = new DataView(d.buffer);
  d.set([0x73, 0x6d, 0x64, 0x73]);
  v.setUint16(8, d.length, true);
  d[0x14] = tracks.length;
  v.setUint16(0x16, wdsId, true);
  v.setUint16(0x1e, tp, true);
  v.setUint16(0x20, pp, true);
  ptrs.forEach((p, i) => v.setUint16(0x22 + i * 2, p, true));
  d.set(new TextEncoder().encode("test"), tp);
  d.set(body, pp);
  return d;
}

function makeDwds(tag: number): Uint8Array {
  const n = 2;
  const hdr = 0x30 + n * 16;
  const starts = [16, 16 + s1.length];
  const body = 16 + s1.length + s2.length;
  const d = new Uint8Array(hdr + body);
  const v = new DataView(d.buffer);
  d.set([0x64, 0x77, 0x64, 0x73]);
  v.setUint32(0x10, hdr, true);
  v.setUint32(0x14, body, true);
  v.setUint32(0x1c, n - 1, true);
  v.setUint32(0x20, tag, true);
  starts.forEach((s, i) => {
    const e = 0x30 + i * 16;
    v.setUint32(e, s, true);
    d[e + 7] = 0;
    d.set([0x7f - 0x10, 4, 0x40, 0x10, 0x0f, 1], e + 8);
  });
  d.set(s1, hdr + 16);
  d.set(s2, hdr + 16 + s1.length);
  return d;
}

describe("driver formats", () => {
  test("smds tracks are merged and looped over the LCM of their loop lengths", () => {
    const r = parseSmds(makeSmds(7), 0)!;
    expect(r.wdsId).toBe(7);
    expect(r.title).toBe("test");
    const ev = r.seq.events;
    expect(r.seq.linear).toBe(true);
    let tick = 0;
    let start = -1;
    let end = -1;
    for (const e of ev) {
      tick += e.delta;
      if (e.kind === LOOP_START) start = tick;
      if (e.kind === LOOP_END) end = tick;
    }
    expect([start, end]).toEqual([0, 288]);
    const notes = (ch: number) => ev.filter((e) => e.kind === NOTE_ON && e.ch === ch).length;
    expect([notes(0), notes(1)]).toEqual([3, 2]);
  });

  test("smds opcodes 0xc3 and 0x9c skip their arguments instead of playing them as notes", () => {
    const r = parseSmds(
      makeSmds(0, [[0x91, 0xc3, 0x0e, 0x9c, 0x35, 0x00, 0x1e, 100, 3, 0x90]]),
      0,
    )!;
    const notes = r.seq.events.filter((e) => e.kind === NOTE_ON);
    expect(notes.map((e) => e.b)).toEqual([100]);
  });

  test("dwds entries become single-tone programs with their own sample spans", () => {
    const b = parseWds(makeDwds(3), 0)!;
    expect(b.tag).toBe(3);
    expect(b.vagOffsets).toEqual([0, 16, 16 + s1.length]);
    expect(b.vagSizes).toEqual([0, s1.length, s2.length]);
    expect(b.programs[1]?.tones[0].vag).toBe(2);
  });

  test("FFT songs pair with the sample set whose bank tag they name", async () => {
    const lib = new Library();
    for (const [d, name] of [
      [makeDwds(1), "OTHER.WD"],
      [makeDwds(0), "WAVESET.WD"],
      [makeSmds(0), "MUSIC_01.SMD"],
    ] as const) {
      const r = await scanFile(file(d, name), [], () => {});
      lib.add(name, r.kind, r);
    }
    expect(lib.songs.length).toBe(1);
    expect(lib.banks.map((b) => b.fit)).toEqual([1, 1]);
    expect(lib.bank(lib.songs[0].bankId)?.label).toBe("WAVESET.WD");
  });

  test("a VB stored after a sector-padded VH is found by its sample end flags", async () => {
    const vab = makeVab({0: [{vag: 1}], 1: [{vag: 2}]}, [s1, s2]);
    const vhLen = 32 + 2048 + 2 * 512 + 512;
    const padded = new Uint8Array(0x1000 + vab.length);
    padded.set(vab.subarray(0, vhLen), 0);
    padded.set(vab.subarray(vhLen), 0x1000);
    const r = await scanFile(file(padded, "PACK.DAT"), [], () => {});
    expect(r.banks.length).toBe(1);
    expect(r.banks[0].fit).toBe(1);
    expect(r.banks[0].vb).toEqual(vab.subarray(vhLen));
  });

  test("driver ADSR overrides replace only the fields that are set", () => {
    expect(overrideAdsr(0x80ff, 0x5fc8, [-1, -1, -1, -1, -1])).toEqual([0x80ff, 0x5fc8]);
    expect(overrideAdsr(0x80ff, 0x5fc8, [0x10, -1, 2, -1, 3])).toEqual([0x90f2, 0x5fc3]);
  });
});
