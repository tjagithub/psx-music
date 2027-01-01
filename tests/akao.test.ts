import {describe, expect, test} from "bun:test";
import {parseAkaoSeq} from "@psx/formats/akao";
import {akaoBank, parseAkaoSet} from "@psx/formats/akao-set";
import {LOOP_END, LOOP_START, NOTE_OFF, NOTE_ON, PROGRAM, TEMPO} from "@psx/formats/seq";
import {Library} from "../src/library/library";
import {playedKeys, songBank, usedPrograms} from "../src/player/song-bank";
import {align} from "@psx/scan/finders/akao-scan";
import {scanFile} from "@psx/scan/files";

function le(d: number[], v: number, n = 4): void {
  for (let i = 0; i < n; i++) d.push((v >>> (8 * i)) & 0xff);
}
const AKAO = [0x41, 0x4b, 0x41, 0x4f];

/** One-track AKAO v2 sequence with id 7 and reverb mode 5. */
function seqBytes(track: number[]): Uint8Array<ArrayBuffer> {
  const d = [...AKAO];
  le(d, 7, 2);
  le(d, 0x12 + track.length, 2);
  le(d, 5, 2);
  d.push(0x98, 0x02, 0x24, 0x15, 0x43, 0x47);
  le(d, 1);
  while (d.length < 0x20) d.push(0);
  le(d, 0, 2);
  return Uint8Array.from([...d, ...track]);
}

/** Sample set at SPU 0x8000 with one articulation (32) whose pitch plays key 72. */
function setBytes(): Uint8Array<ArrayBuffer> {
  const d = [...AKAO, 0, 0, 0, 0];
  while (d.length < 0x10) d.push(0);
  le(d, 0x8000);
  le(d, 64);
  le(d, 32);
  le(d, 33);
  while (d.length < 0x40) d.push(0);
  le(d, 0x8000);
  le(d, 0x8010);
  d.push(0, 15, 15, 127, 8, 5, 7, 7);
  le(d, 0x1000);
  while (d.length < 0x80) d.push(0);
  const body = Array.from({length: 64}, () => 0);
  body[0x31] = 3;
  return Uint8Array.from([...d, ...body]);
}

// Tempo, octave 4, program 32, key-split program, then an endless loop of a C and a rest (24 ticks each).
const TRACK = [
  0xfc, 0x00, 0x00, 0x60, 0xa5, 4, 0xa1, 32, 0xfc, 0x14, 4, 0, 0xc8, 0x03, 0x92, 0xca, 33, 0, 60, 0,
  0, 0, 0, 0, 34, 61, 127, 0, 52, 7, 12, 0, 0xff,
];

describe("AKAO", () => {
  test("sequence: notes, loop, tempo and the key-split instrument", () => {
    const song = parseAkaoSeq(seqBytes(TRACK), 0);
    if (!song) throw new Error("not parsed");
    const {seq} = song;
    expect(song.id).toBe(7);
    expect(seq.reverb?.type).toBe(5);
    expect(seq.resolution).toBe(0x30);
    expect(seq.events.find((e) => e.kind === TEMPO)?.a).toBe(Math.round(13107200000 / 0x6000));
    expect(seq.events.flatMap((e) => (e.kind === PROGRAM ? [e.a] : []))).toEqual([32, 256]);
    const on = seq.events.findIndex((e) => e.kind === NOTE_ON);
    expect(seq.events[on].a).toBe(48);
    const off = seq.events.findIndex((e, i) => i > on && e.kind === NOTE_OFF);
    expect(seq.events.slice(on + 1, off + 1).reduce((t, e) => t + e.delta, 0)).toBe(22);
    expect(
      seq.events.some((e) => e.kind === LOOP_START) && seq.events.some((e) => e.kind === LOOP_END),
    ).toBe(true);
    const split = seq.instruments?.[256] ?? [];
    expect(split.map((r) => [r.prog, r.min, r.max])).toEqual([
      [33, 0, 60],
      [34, 61, 127],
    ]);
    expect(split[1].adsr).toEqual([0, 52, 7, 12]);
    expect([...song.arts].sort()).toEqual([32, 33, 34]);
  });

  test("a jump to before the data ends the track", () => {
    const {seq} = parseAkaoSeq(seqBytes([0x03, 0xfc, 0x06, 0x00, 0x80]), 0)!;
    expect(seq.events.filter((e) => e.kind === NOTE_ON)).toHaveLength(1);
  });

  test("sample set: root key, explicit loop address, and song instruments built on it", () => {
    const set = parseAkaoSet(setBytes(), 0);
    if (!set) throw new Error("not parsed");
    expect(set.top).toBe(32);
    const bank = akaoBank([set]);
    const t = bank.programs[32]?.tones[0];
    if (!t) throw new Error("no tone");
    expect([t.center, t.shift, t.loop]).toEqual([72, 0, 0x8010]);
    expect(bank.vagOffsets[t.vag]).toBe(0x8000);
    const b = songBank(
      {name: "x", mvol: 127, ...bank},
      {256: [{prog: 32, min: 24, max: 24, key: 60, vol: 100, pan: 20}]},
    );
    const d = b.programs[256]?.tones[0];
    expect([d?.center, d?.vol, d?.pan, d?.vag]).toEqual([72 + 24 - 60, 100, 20, t.vag]);
  });

  test("sample set: copies of the last articulation only fill the table", () => {
    const one = setBytes();
    const entry = one.subarray(0x40, 0x80);
    const d = Uint8Array.from([
      ...one.subarray(0, 0x80),
      ...entry,
      ...entry,
      ...one.subarray(0x80),
    ]);
    d[0x1c] = 35;
    expect(parseAkaoSet(d, 0)?.arts.map(Boolean)).toEqual([true]);
    d[0x80 + 0x11] = 0x20;
    expect(parseAkaoSet(d, 0)?.arts.map(Boolean)).toEqual([true, true, true]);
  });

  test("programs a song uses: song instruments count as the programs their regions copy", () => {
    const kit = {
      384: [
        {prog: 53, min: 30, max: 30, key: 60, vol: 100, pan: 64},
        {prog: 40, min: 31, max: 32, vol: 100, pan: 64},
      ],
    };
    const notes = [
      {prog: 5, note: 60},
      {prog: 384, note: 30},
      {prog: 384, note: 32},
      {prog: 384, note: 40},
    ];
    expect([...usedPrograms(notes, kit)].sort((a, b) => a - b)).toEqual([5, 40, 53]);
    // a region with a key plays the copied program on that key; one without keeps the note
    expect([...playedKeys([{notes, instruments: kit}])]).toEqual([
      [5, [60]],
      [53, [60]],
      [40, [32]],
    ]);
  });

  test("songs pair with sets in build order", () => {
    expect(
      align([{top: 43}, {top: 40}, {top: 38}], [{top: 43}, {top: 44}, {top: 40}, {top: 38}]),
    ).toEqual([0, 2, 3]);
    expect(align([{top: 40}, {top: 43}], [{top: 43}, {top: 40}])).toEqual([1, 0]);
  });

  test("an older build with another song's number goes with the song it matches", async () => {
    const song = (id: number, year: number, track: number[]) => {
      const d = seqBytes(track);
      d[4] = id;
      d[10] = year;
      return d;
    };
    /** A set whose n articulations each have a sample of their own. */
    const set = (n: number) => {
      const one = setBytes();
      const arts = Array.from({length: n}, (_, i) => {
        const e = one.slice(0x40, 0x80);
        e[0] = e[4] = i * 0x10;
        return [...e];
      });
      const d = Uint8Array.from([...one.subarray(0, 0x40), ...arts.flat(), ...one.subarray(0x80)]);
      d[0x1c] = 32 + n;
      return d;
    };
    const plain = [0xfc, 0x00, 0x00, 0x60, 0xa1, 32, 0x03, 0x92, 0xa0];
    const blocks = [
      set(1),
      set(3),
      song(7, 0x97, TRACK),
      song(7, 0x98, plain),
      song(7, 0x98, plain),
      song(8, 0x99, TRACK),
    ];
    const disc = new Uint8Array(blocks.length * 0x800);
    for (let i = 0; i < blocks.length; i++) disc.set(blocks[i], i * 0x800);
    const f = new File([disc], "PE.IMG");
    const r = await scanFile(f, [f], () => {});
    expect(r.seqs.map((s) => [s.part?.name, s.tag])).toEqual([
      ["Song 8 (1997-02-24 build)", 1],
      ["Song 7", 0],
      ["Song 7", 0],
      ["Song 8", 1],
    ]);
  });

  test("the library lists songs by the game's numbers, not by their place on the disc", async () => {
    const disc = new Uint8Array(3 * 0x800);
    [12, 9, 30].forEach((id, i) => {
      const d = seqBytes([0xfc, 0x00, 0x00, 0x60 + i, 0xa1, 32, 0x03, 0x92, 0xa0]);
      d[4] = id;
      disc.set(d, i * 0x800);
    });
    const f = new File([disc], "PE.IMG");
    const r = await scanFile(f, [f], () => {});
    const lib = new Library();
    lib.add(f.name, r.kind, r, undefined, r.tags);
    expect(lib.songs.map((s) => s.short)).toEqual(["Song 9", "Song 12", "Song 30"]);
  });

  test("a disc file with a set and a song plays the song from that set", async () => {
    const song = seqBytes([0xfc, 0x00, 0x00, 0x60, 0xa1, 32, 0x03, 0x92, 0xa0]);
    const pad = new Uint8Array(0x800 - (setBytes().length % 0x800));
    const f = new File([setBytes(), pad, song], "PE.IMG");
    const r = await scanFile(f, [f], () => {});
    const lib = new Library();
    lib.add(f.name, r.kind, r, undefined, r.tags);
    expect(lib.songs.map((s) => s.label)).toEqual(["PE.IMG · Song 7"]);
    expect(lib.bank(lib.songs[0].bankId)?.bank.programs[32]?.tones[0].loop).toBe(0x8010);
  });
});
