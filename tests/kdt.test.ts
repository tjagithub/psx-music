import {describe, expect, test} from "bun:test";
import {parseSdsq} from "@psx/formats/kdt";
import {kdtTitle, parseTitles} from "@psx/scan/titles";
import {CC, LOOP_END, LOOP_START, NOTE_OFF, NOTE_ON, PROGRAM, TEMPO} from "@psx/formats/seq";
import {Library} from "../src/library/library";
import {scanFile} from "@psx/scan/files";
import {encodeAdpcm, makeVab, sine} from "./fixtures";

function le(d: number[], v: number, n = 4): void {
  for (let i = 0; i < n; i++) d.push((v >>> (8 * i)) & 0xff);
}
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

/** KDT2 entry wrapping a one-track KDT1 at timebase 480. */
function kdt2(index: number, track: number[]): number[] {
  const k: number[] = [...ascii("KDT1")];
  le(k, 2 + track.length);
  le(k, 480);
  le(k, 1);
  le(k, track.length, 2);
  k.push(...track);
  const e: number[] = [...ascii("KDT2")];
  le(e, k.length);
  le(e, index);
  le(e, 0);
  return [...e, ...k];
}

function sdsq(id: number, tracks: number[][]): Uint8Array {
  const entries = tracks.map((t, i) => kdt2(i + 1, t));
  const body = entries.flat();
  const d: number[] = [...ascii("SDSQ")];
  le(d, 0x10);
  le(d, (body.length + 0x14) & 0xffff);
  le(d, id);
  d.push(...ascii("KCET"));
  le(d, body.length + 12);
  d.push(...ascii("TSDB"));
  le(d, body.length + 4);
  le(d, entries.length);
  return new Uint8Array([...d, ...body]);
}

// Channel 3, tempo 52, program 5, reverb depth NRPN, reverb on, then a forever loop: a chord whose
// top note is released by 0xca (last key) and its root by velocity 0, then the loop end.
const song = [
  0,
  0xc6,
  3,
  0,
  0xc7,
  52,
  0,
  0xc9,
  5,
  0,
  0xe3,
  16,
  0,
  0xe2,
  16,
  0,
  0x86,
  100,
  0,
  0xdb,
  2,
  0,
  0xe3,
  20,
  0,
  0x86,
  127,
  0,
  60,
  100 | 0x80,
  64,
  90,
  10,
  0xca,
  5,
  60,
  0,
  20,
  0xe3,
  30,
  0,
  0xff,
  0,
];

describe("Konami SDSQ + KDT1 (Vandal Hearts 2)", () => {
  test("channels, tempo, chords, note-offs, loops and reverb", () => {
    const [s] = parseSdsq(sdsq(4, [song]), 0);
    expect(s).toMatchObject({id: 4, index: 1});
    const ev = s.seq.events;
    let t = 0;
    const at = ev.map((e) => (t += e.delta));
    const find = (kind: number, a?: number) =>
      ev.findIndex((e) => e.kind === kind && (a === undefined || e.a === a));
    // Step 106 at 577.7 updates/s on the driver's 120-tick quarter: 1.128 * 106 = 119.6 BPM.
    expect(60e6 / ev[find(TEMPO)].a).toBeCloseTo(119.6, 1);
    expect(ev[find(PROGRAM)]).toMatchObject({ch: 3, a: 5});
    expect(ev[find(CC, 91)]).toMatchObject({ch: 3, b: 127});
    expect(ev.filter((e) => e.kind === CC && (e.a === 6 || e.a >= 98)).length).toBe(0);
    expect(ev.filter((e) => e.kind === NOTE_ON).map((e) => [e.ch, e.a, e.b])).toEqual([
      [3, 60, 100],
      [3, 64, 90],
    ]);
    expect(at[find(NOTE_OFF, 64)] - at[find(NOTE_ON, 64)]).toBe(10);
    expect(at[find(NOTE_OFF, 60)] - at[find(NOTE_ON, 60)]).toBe(15);
    expect(at[find(LOOP_END)] - at[find(LOOP_START)]).toBe(35);
    expect(s.seq.reverb).toEqual({type: 5, depth: 100 << 8});
  });

  test("a sequence that sets no reverb depth gets the one from sound init", () => {
    const [s] = parseSdsq(sdsq(1, [[0, 60, 100, 10, 60, 0, 0, 0xff, 0]]), 0);
    expect(s.seq.reverb).toEqual({type: 5, depth: 0x2800});
  });

  test("the loop is song-wide: a track without loop marks goes back too", () => {
    // Track 0 marks the loop at tick 0 and ends it at 40; track 1 plays a note at 0 (before the loop) and 20, then ends.
    const t0 = [0, 0xe3, 20, 0, 0x86, 127, 40, 0xe3, 30, 0, 0xff, 0];
    const t1 = [0, 50, 100, 10, 50, 0, 10, 52, 100, 10, 52, 0, 0, 0xff, 0];
    const k: number[] = [...ascii("KDT1")];
    le(k, 0);
    le(k, 480);
    le(k, 2);
    le(k, t0.length, 2);
    le(k, t1.length, 2);
    k.push(...t0, ...t1);
    const e: number[] = [...ascii("KDT2")];
    le(e, k.length);
    le(e, 1);
    le(e, 0);
    const b = sdsq(1, []);
    const d = new Uint8Array([...b.subarray(0, 0x20), 1, 0, 0, 0, ...e, ...k]);
    const ev = parseSdsq(d, 0)[0].seq.events;
    let t = 0;
    const timed = ev.map((x) => ({...x, at: (t += x.delta)}));
    const start = timed.find((x) => x.kind === LOOP_START)?.at ?? -1;
    const end = timed.find((x) => x.kind === LOOP_END)?.at ?? -1;
    expect([start, end]).toEqual([1, 41]);
    const inLoop = timed
      .filter((x) => x.at >= start && x.at < end && x.kind === NOTE_ON)
      .map((x) => [x.a, x.at]);
    expect(inLoop).toEqual([[52, 20]]);
  });

  test("titles apply only when block id, size and part all match", () => {
    const t = parseTitles(
      "7\t53d8\t1\tWarfare on a Plain\n32\t61f0\t2\tTraveling on the Train #2?\n",
    );
    expect(t.get("7:21464:1")).toBe("Warfare on a Plain");
    expect(t.get("32:25072:2")).toBe("Traveling on the Train #2?");
    expect(kdtTitle(7, 0x53d8, 1)).toBe("Warfare on a Plain");
    expect(kdtTitle(7, 0x53d8, 2)).toBeUndefined();
    expect(kdtTitle(7, 0x1234, 1)).toBeUndefined();
  });

  test("every KDT2 entry of a block is a song; 0xcb skips the next delta", () => {
    const short = [0, 60, 64, 8, 0xcb, 62, 64, 4, 0xca, 0, 0xff, 0];
    const list = parseSdsq(sdsq(37, [song, short]), 0);
    expect(list.map((x) => [x.id, x.index])).toEqual([
      [37, 1],
      [37, 2],
    ]);
    const ev = list[1].seq.events.filter((e) => e.kind === NOTE_ON || e.kind === NOTE_OFF);
    expect(ev.map((e) => [e.kind, e.a, e.delta])).toEqual([
      [NOTE_ON, 60, 0],
      [NOTE_OFF, 60, 8],
      [NOTE_ON, 62, 0],
      [NOTE_OFF, 62, 4],
    ]);
  });

  test("scan finds the songs and pairs them with the VAB in an SD00 container", async () => {
    const song0 = sdsq(4, [song]);
    const sd = new Uint8Array(0x20);
    sd.set(ascii("SD00"));
    const bulk = new Uint8Array(0x800 + 0x20 + 0x4000);
    bulk.set(song0);
    bulk.set(sd, 0x800);
    bulk.set(makeVab({5: [{vag: 1}]}, [encodeAdpcm(sine(28 * 100, 50))]), 0x820);
    const r = await scanFile(new File([bulk], "SD_BULK.BIN"), [], () => {});
    expect(r.banks.map((b) => b.family)).toEqual(["kdt"]);
    expect(r.seqs.map((s) => [s.part?.name, s.family])).toEqual([["Song 4", "kdt"]]);
    const lib = new Library();
    lib.add("SD_BULK.BIN", r.kind, r);
    expect(lib.songs[0].bankId).toBe(lib.banks[0].id);
    expect(lib.songs[0].short).toBe("Song 4");
  });

  test("a block names its parts by block id; short entries only make a sound-effect set", async () => {
    const long = [0, 0xc7, 10, 0, 60, 100, 0x9f, 0x40, 60, 0, 0, 0xff, 0];
    const blip = [0, 60, 100, 10, 60, 0, 0, 0xff, 0];
    const bulk = new Uint8Array(0x1800);
    bulk.set(sdsq(16, [long, blip]));
    bulk.set(
      sdsq(37, [
        [0, 64, 100, 10, 64, 0, 0, 0xff, 0],
        [0, 62, 100, 10, 62, 0, 0, 0xff, 0],
      ]),
      0x800,
    );
    const r = await scanFile(new File([bulk], "SD_BULK.BIN"), [], () => {});
    const lib = new Library();
    lib.add("SD_BULK.BIN", r.kind, r);
    expect(lib.songs.map((s) => s.short)).toEqual([
      "Song 16",
      "Song 16 · Part 2",
      "Sound effects 37 · SFX 1",
      "Sound effects 37 · SFX 2",
    ]);
  });
});

describe("bare KDT1 songs (Silent Hill)", () => {
  test("a sector-aligned song plays on the plain VAB after it; the stale copy in its padding is skipped", async () => {
    const track = [0, 0x87, 0, 0, 0xc9, 5, 0, 60, 100, 10, 60, 0, 0, 0xff, 0];
    const k: number[] = [...ascii("KDT1")];
    le(k, 16 + 2 + track.length);
    le(k, 480);
    le(k, 1);
    le(k, track.length, 2);
    k.push(...track);
    const file = new Uint8Array(0x800 + 0x4000);
    file.set(k);
    file.set(k.slice(0, 24), (k.length + 3) & ~3);
    file.set(k, 0x7f0 - 3);
    file.set(makeVab({5: [{vag: 1}]}, [encodeAdpcm(sine(28 * 100, 50))]), 0x800);
    const r = await scanFile(new File([file], "SILENT"), [], () => {});
    expect(r.banks.map((b) => b.family)).toEqual(["sony"]);
    expect(r.seqs.map((s) => [s.offset, s.family])).toEqual([[0, "kdt"]]);
    expect(r.seqs[0].seq.events.filter((e) => e.kind === CC && e.a === 7).map((e) => e.b)).toEqual([
      110,
    ]);
    const lib = new Library();
    lib.add("SILENT", r.kind, r);
    expect(lib.songs[0].bankId).toBe(lib.banks[0].id);
  });
});
