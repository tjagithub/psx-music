import {describe, expect, test} from "bun:test";
import {type MgsWaves} from "@psx/formats/mgs-sound";
import {parseSm} from "@psx/formats/mgs-song";
import * as S from "@psx/formats/seq";
const {ADSR, CC, GLIDE, NOTE_OFF, NOTE_ON, PROGRAM, RELEASE_CUT, SLUR} = S;
type Sequence = S.Sequence;
import {merge} from "@psx/scan/finders/mgs-bank";

const le = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
/** An event as the file has it: velocity, gate, step, note or command. */
const ev = (note: number, step = 0, gate = 0, vel = 0) => [vel, gate, step, note];
const END = ev(0xff);

/** A .sm file with one song of one track. */
function song(...events: number[][]): Sequence {
  return songWith(undefined, ...events);
}

function songWith(drums: number | undefined, ...events: number[][]): Sequence {
  const table = 8;
  const start = table + 13 * 4;
  const head = [...le(1), ...le(table), ...le(start), ...Array.from({length: 12 * 4}, () => 0)];
  return parseSm(new Uint8Array([...head, ...events.flat(), ...END]), drums)[0]!;
}

/** [tick, kind, value] of the events of the given kinds. */
function of(seq: Sequence, ...kinds: number[]) {
  let tick = 0;
  return seq.events.flatMap((e) => {
    tick += e.delta;
    return kinds.includes(e.kind) ? [[tick, e.kind, e.a]] : [];
  });
}

describe(".sm song", () => {
  test("drum notes play the instrument after the disc's drum base", () => {
    const eu = song(ev(0xd0, 255), ev(0x4a, 48, 50, 100));
    const us = songWith(0x4f, ev(0xd0, 255), ev(0x4a, 48, 50, 100));
    expect([of(eu, PROGRAM), of(us, PROGRAM)]).toEqual([
      [[0, PROGRAM, 0x50]],
      [[0, PROGRAM, 0x51]],
    ]);
  });

  test("gates a note to a share of its step", () => {
    const seq = song(ev(0xd0, 255), ev(60, 48, 50, 100), ev(62, 48, 50, 100));
    expect(of(seq, NOTE_ON, NOTE_OFF)).toEqual([
      [0, NOTE_ON, 60],
      [24, NOTE_OFF, 60],
      [48, NOTE_ON, 62],
      [72, NOTE_OFF, 62],
    ]);
    // 98.4 updates a second, one step each at tempo 255
    expect(seq.tempo).toBeCloseTo((48 * 256 * 1e6) / ((44100 / 448) * 255), 0);
  });

  test("slurs a note into the next after a full gate", () => {
    const seq = song(ev(60, 24, 100, 100), ev(64, 24, 50, 100));
    expect(of(seq, SLUR, NOTE_OFF, NOTE_ON).slice(0, 4)).toEqual([
      [0, NOTE_ON, 60],
      [24, SLUR, 0],
      [24, NOTE_OFF, 60],
      [24, NOTE_ON, 64],
    ]);
  });

  test("hurries the release on a note's last step and halves the volume scale", () => {
    const seq = song(ev(0xd5, 200), ev(60, 12, 50, 90), ev(62, 12, 100, 90));
    expect(of(seq, ADSR).filter((e) => e[2] === RELEASE_CUT)).toEqual([[11, ADSR, RELEASE_CUT]]);
    expect(seq.events.find((e) => e.kind === CC && e.a === 7)?.b).toBe(100);
    expect(seq.mono).toBe(true);
  });

  test("is louder panned to a side than at centre, as the driver's pan table is", () => {
    const level = song(ev(60, 12, 50, 90)).panLevel!;
    expect(level[64]).toBe(1);
    expect(level[0]).toBeCloseTo(127 / 80);
    expect(level[127]).toBeCloseTo(127 / 80);
  });

  test("plays drum notes on their own instrument and follows a sweep", () => {
    const seq = song(ev(0x49, 12, 50, 90), ev(0xd2, 7), ev(60, 48, 100, 90), ev(0xe4, 12, 6, 67));
    expect(of(seq, PROGRAM)).toEqual([
      [0, PROGRAM, 0x4f],
      [12, PROGRAM, 7],
    ]);
    expect(of(seq, NOTE_ON)[0]).toEqual([0, NOTE_ON, 36]);
    expect(of(seq, GLIDE)).toEqual([[24, GLIDE, 7]]);
  });

  test("counts repeats and marks the song loop", () => {
    const repeated = song(ev(0xe7), ev(60, 12, 50, 90), ev(0xe8, 3));
    expect(of(repeated, NOTE_ON).map((e) => e[0])).toEqual([0, 12, 24]);
    const looped = song(ev(0xeb), ev(60, 12, 50, 90), ev(0xec));
    expect(of(looped, NOTE_ON).length).toBeGreaterThan(1);
  });
});

test("merges wave banks into the driver's instrument numbers", () => {
  const entry = (offset: number) => ({
    offset,
    adsr1: 0,
    adsr2: 0,
    center: 48,
    shift: 0,
    pan: 64,
    vol: 127,
  });
  const body = new Uint8Array(64);
  body[2] = body[34] = 0x11;
  const bank = (first: number): MgsWaves => ({first, entries: [entry(0), entry(32)], body});
  const merged = merge([bank(0), bank(128)])!;
  expect(merged.programs.flatMap((p, i) => (p ? [i] : []))).toEqual([0, 1, 128, 129]);
  expect(merged.vagOffsets).toEqual([0, 0, 32, 64, 96]);
  expect(merged.programs[128]!.tones[0]).toMatchObject({prog: 128, vag: 3, pbmax: 2});
});
