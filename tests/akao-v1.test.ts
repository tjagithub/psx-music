import {describe, expect, test} from "bun:test";
import {parseAkaoSeq} from "../src/formats/akao";
import {akaoBank, parseInstrSet} from "../src/formats/akao-set";
import {isLzs, unLzs} from "../src/formats/lzs";
import {
  ADSR,
  LOOP_END,
  LOOP_START,
  NOTE_ON,
  PROGRAM,
  type Sequence,
  TEMPO,
} from "../src/formats/seq";
import {scanPackedAkao} from "../src/scan/akao-packed";
import {finishAkao, fitsOverlay} from "../src/scan/akao-scan";
import type {ScanResult} from "../src/scan/scanner";
import {memorySource} from "../src/scan/sources";

function le(d: number[], v: number, n = 4): void {
  for (let i = 0; i < n; i++) d.push((v >>> (8 * i)) & 0xff);
}
const bytes = (s: string): number[] => Array.from(s, (c) => c.charCodeAt(0));

/**
 * FF7-style song 12: tempo, octave, program 32, alternate voice (release 12), a drum kit, then an
 * endless loop of drum key 0.
 */
function songBytes(): Uint8Array<ArrayBuffer> {
  const track = [
    0xe8, 0x00, 0x60, 0xa5, 4, 0xa1, 32, 0xf8, 0x0c, 0xec, 0x04, 0x00, 0x00, 0xee, 0xfc, 0xff, 0x21,
    0x3c, 0x80, 0x3f, 0x40,
  ];
  const d = bytes("AKAO");
  le(d, 12, 2);
  le(d, 6 + track.length, 2);
  le(d, 3, 2);
  d.push(0x96, 0x12, 0x18, 0x22, 0x45, 0x00);
  le(d, 1);
  le(d, 0, 2);
  return Uint8Array.from([...d, ...track]);
}

/** LZS with every byte a literal. */
function pack(d: Uint8Array): Uint8Array<ArrayBuffer> {
  const out: number[] = [];
  for (let i = 0; i < d.length; i += 8) out.push(0xff, ...d.subarray(i, i + 8));
  const head: number[] = [];
  le(head, out.length);
  return Uint8Array.from([...head, ...out]);
}

function instr(): {all: Uint8Array<ArrayBuffer>; dat: Uint8Array<ArrayBuffer>} {
  const all: number[] = [];
  le(all, 0x1010);
  le(all, 32);
  while (all.length < 0x10 + 32) all.push(0);
  all[0x10 + 0x11] = 3;
  const dat: number[] = [];
  le(dat, 0x1010);
  le(dat, 0x1020);
  dat.push(0, 15, 15, 127, 8, 5, 7, 7);
  le(dat, 0x1000);
  while (dat.length < 0x80) dat.push(0);
  return {all: Uint8Array.from(all), dat: Uint8Array.from(dat)};
}

/** A set of n one-block arts at dest, numbered from first. */
function artSet(dest: number, n: number, first: number) {
  const arts = Array.from({length: n}, (_, i) => ({
    start: dest + i * 16,
    loop: dest + i * 16,
    center: 72,
    shift: 0,
    adsr1: 0,
    adsr2: 0,
  }));
  return {dest, first, arts, samples: new Uint8Array(n * 16), top: first + n - 1};
}
const play = (notes: [number, number][], instruments?: Sequence["instruments"]): Sequence => ({
  resolution: 48,
  tempo: 500000,
  beats: 0,
  byteLength: 0,
  instruments,
  events: notes.flatMap(([p, k]) => [
    {delta: 0, kind: PROGRAM, ch: 0, a: p, b: 0},
    {delta: 1, kind: NOTE_ON, ch: 0, a: k, b: 100},
  ]),
});

describe("AKAO version 1 (FF7)", () => {
  test("LZS: literals, window copies, overlapping copies", () => {
    const d = Uint8Array.from([
      14,
      0,
      0,
      0,
      0xff,
      ...bytes("ABCDEFGH"),
      0x00,
      0xee,
      0xf0,
      0xf5,
      0xf2,
    ]);
    expect(isLzs(d)).toBe(true);
    expect(String.fromCharCode(...unLzs(d))).toBe("ABCDEFGHABCHABCH");
    expect(Array.from(unLzs(Uint8Array.from([3, 0, 0, 0, 0x00, 0x00, 0xf0])))).toEqual([0, 0, 0]);
  });

  test("song: 0x14 track table, top-level tempo, 5-byte drum kit, jump loop", () => {
    const song = parseAkaoSeq(songBytes(), 0);
    if (!song) throw new Error("not parsed");
    expect([song.id, song.version, song.unknown]).toEqual([12, 1, []]);
    const {seq} = song;
    expect(seq.events.find((e) => e.kind === TEMPO)?.a).toBe(
      Math.round((48 * 65536 * 0x43d1 * 1e6) / 4233600 / 0x6000),
    );
    expect(seq.events.flatMap((e) => (e.kind === PROGRAM ? [e.a] : []))).toEqual([32, 384]);
    expect(seq.events.flatMap((e) => (e.kind === ADSR ? [[e.a, e.b]] : []))).toEqual([[5, 12]]);
    expect(seq.instruments?.[384]).toEqual([
      {prog: 0x21, min: 24, max: 24, key: 0x3c, vol: 127, pan: 0x40, reverb: false},
    ]);
    expect(
      seq.events.some((e) => e.kind === LOOP_START) && seq.events.some((e) => e.kind === LOOP_END),
    ).toBe(true);
  });

  test("a corrupt build stamp is not a song", () => {
    const d = songBytes();
    d[11] = 0x13;
    expect(parseAkaoSeq(d, 0)).toBeNull();
  });

  test("INSTR2 overlay: replaces the arts it overwrites, and only sampled-phrase songs use it", () => {
    const base = artSet(0x1000, 6, 0);
    const over = {...artSet(0x1030, 2, 3), samples: new Uint8Array(48)};
    const bank = akaoBank([base, over]);
    expect(bank.programs.map((p) => !!p)).toEqual([
      true,
      true,
      true,
      true,
      true,
      false,
      ...new Array(250).fill(false),
    ]);
    expect(
      fitsOverlay(
        play([
          [0, 40],
          [3, 60],
          [4, 60],
          [3, 60],
        ]),
        base,
        over,
      ),
    ).toBe(true);
    expect(
      fitsOverlay(
        play([
          [3, 60],
          [3, 62],
        ]),
        base,
        over,
      ),
    ).toBe(false);
    expect(
      fitsOverlay(
        play([
          [3, 60],
          [5, 60],
        ]),
        base,
        over,
      ),
    ).toBe(false);
    expect(fitsOverlay(play([[0, 40]]), base, over)).toBe(false);
    const kit = {
      384: [
        {prog: 3, min: 30, max: 30, key: 60, vol: 100, pan: 64},
        {prog: 3, min: 31, max: 31, key: 67, vol: 100, pan: 64},
      ],
    };
    expect(
      fitsOverlay(
        play(
          [
            [384, 30],
            [384, 31],
          ],
          kit,
        ),
        base,
        over,
      ),
    ).toBe(false);
  });

  test("SOUND/INSTR set and packed songs pair as one bank", async () => {
    const {all, dat} = instr();
    const set = parseInstrSet(all, dat);
    if (!set) throw new Error("not parsed");
    expect([set.top, set.arts[1], set.arts[0]?.center, set.samples.length]).toEqual([
      0,
      null,
      72,
      32,
    ]);
    expect(akaoBank([set]).vb.length).toBe(0x1030);
    const song = pack(songBytes());
    const disc = new Uint8Array(0x3000);
    disc.set(all, 0);
    disc.set(dat, 0x1000);
    disc.set(song, 0x2000);
    const list = [
      {path: "SOUND/INSTR.ALL", offset: 0, size: all.length},
      {path: "SOUND/INSTR.DAT", offset: 0x1000, size: dat.length},
      {path: "FIELD/A.DAT", offset: 0x2000, size: song.length},
      {path: "FIELD/B.DAT", offset: 0x2000, size: song.length},
    ];
    const out: ScanResult = {banks: [], seqs: [], vags: []};
    const ctx = {
      origin: "FF7.BIN",
      place: (o: number) => ({name: String(o), file: "", inner: o}),
      files: () => list,
    };
    await scanPackedAkao(memorySource(disc), ctx, out);
    finishAkao(out);
    expect(out.seqs.map((s) => [s.name, s.part?.name])).toEqual([
      ["FIELD/A.DAT (LZS)@0x0", "Song 12"],
    ]);
    expect(out.banks.map((b) => b.tag)).toEqual([out.seqs[0].tag]);
  });
});
