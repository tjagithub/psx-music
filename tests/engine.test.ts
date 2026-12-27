import {describe, expect, test} from "bun:test";
import {parseSeq} from "@psx/formats/seq";
import {parseVh} from "@psx/formats/vab";
import {renderSong} from "../src/export/render";
import {Engine} from "../src/player/engine";
import {buildTimeline} from "@psx/formats/timeline";
import {VOICES} from "@psx/spu/spu";
import type {Bank} from "../src/player/types";
import {encodeAdpcm, makeSeq, makeVab, sine} from "./fixtures";

const vab = makeVab({0: [{vag: 1}], 1: [{vag: 1, mode: 4}]}, [
  encodeAdpcm(sine(28 * 64, 56), true),
]);
const h = parseVh(vab)!;
const bank: Bank = {
  name: "test",
  mvol: h.mvol,
  programs: h.programs,
  vagOffsets: h.vagOffsets,
  vagSizes: h.vagSizes,
  vb: vab.subarray(h.headerSize),
};

// Two half-second notes on two channels, then end of track (480 ticks = 0.5 s at 120 bpm).
const plain = parseSeq(
  makeSeq([
    0x00, 0x90, 60, 100, 0x00, 0xc1, 1, 0x00, 0x91, 67, 100, 0x83, 0x60, 0x80, 60, 0, 0x00, 0x81,
    67, 0, 0x00, 0xff, 0x2f,
  ]),
)[0];
// An infinite loop around one note.
const looped = parseSeq(
  makeSeq([
    0x00, 0xb0, 99, 20, 0x00, 6, 127, 0x00, 0x90, 60, 100, 0x83, 0x60, 0x80, 60, 0, 0x00, 0xb0, 99,
    30, 0x00, 0xff, 0x2f,
  ]),
)[0];

const rms = (a: Float32Array, from = 0, to = a.length) => {
  let s = 0;
  for (let i = from; i < to; i++) s += a[i] * a[i];
  return Math.sqrt(s / Math.max(1, to - from));
};

test("a note with no free voice takes the one held longest", () => {
  const e = new Engine();
  e.handle({t: "audition", bank});
  for (let n = 0; n <= VOICES; n++)
    e.handle({t: "note", on: true, prog: 0, note: 40 + n, vel: 100});
  const notes = e.spu.voices.map((v) => v.note);
  expect(notes).not.toContain(40);
  expect(notes).toContain(40 + VOICES);
});

describe("timeline", () => {
  test("plain sequence duration", () => {
    const tl = buildTimeline(plain, 2, 8);
    expect(tl.notes.length).toBe(2);
    expect(tl.duration).toBeCloseTo(0.5, 3);
    expect(tl.notes[1].prog).toBe(1);
  });

  test("tempo map and meter", () => {
    const tl = buildTimeline({...looped, beats: 3}, 2, 4);
    expect(tl.tempoMap[0]).toEqual({tick: 0, t: 0, spt: looped.tempo / 1e6 / looped.resolution});
    expect(tl.meter).toMatchObject({
      beat: looped.resolution,
      perBar: 3,
      offset: 0,
      guessed: false,
    });
  });

  test("infinite loop plays N passes then fades", () => {
    const tl = buildTimeline(looped, 2, 4);
    expect(tl.fadeAt).toBeCloseTo(1.0, 3);
    expect(tl.duration).toBeCloseTo(5.0, 3);
  });
});

describe("engine", () => {
  test("renders sound and ends after the sequence", async () => {
    const {L, R} = await renderSong(plain, bank, {reverbType: 0}, 20);
    expect(rms(L, 0, 20000)).toBeGreaterThan(0.01);
    expect(rms(R, 0, 20000)).toBeGreaterThan(0.01);
    expect(L.length / 44100).toBeLessThan(8);
  });

  test("fade ends an infinite loop", async () => {
    const {L} = await renderSong(looped, bank, {loops: 1, fadeSec: 2}, 60);
    expect(L.length / 44100).toBeGreaterThan(2.4);
    expect(L.length / 44100).toBeLessThan(3.6);
  });

  test("voices carry channel and note, and mute silences a channel", () => {
    const e = new Engine();
    e.handle({t: "opts", reverbType: 0, mute: 0b10});
    e.handle({t: "load", seq: plain, bank});
    e.handle({t: "play"});
    const L = new Float32Array(4410);
    const R = new Float32Array(4410);
    e.render(L, R, 0, 4410);
    const on = e.spu.voices.filter((v) => v.on);
    expect(on.map((v) => [v.ch, v.note]).sort()).toEqual([
      [0, 60],
      [1, 67],
    ]);
    expect(on.find((v) => v.ch === 1)!.volL).toBe(0);
    const snap = e.snapshot();
    expect(snap.voices.length).toBe(24 * 7);
    expect(snap.time).toBeCloseTo(0.1, 2);
  });

  test("seek lands on the requested time", () => {
    const e = new Engine();
    e.handle({t: "load", seq: looped, bank});
    e.handle({t: "seek", sec: 1.25});
    expect(e.time).toBeCloseTo(1.25, 5);
  });

  test("a looped sample auditions once, then stops", () => {
    const block = (flags: number) => [0, flags, ...Array.from({length: 14}, () => 0x77)];
    const e = new Engine();
    e.handle({t: "vag", data: Uint8Array.from([...block(4), ...block(3)]), rate: 44100});
    const L = new Float32Array(2048);
    e.render(L, new Float32Array(2048), 0, 2048);
    expect(rms(L.subarray(0, 56))).toBeGreaterThan(0.01);
    expect(rms(L.subarray(1024))).toBe(0);
    expect(e.spu.voices.some((v) => v.on)).toBe(false);
  });

  test("audition plays a program note", () => {
    const e = new Engine();
    e.handle({t: "audition", bank});
    e.handle({t: "note", on: true, prog: 0, note: 72, vel: 100});
    const L = new Float32Array(2048);
    e.render(L, new Float32Array(2048), 0, 2048);
    expect(rms(L)).toBeGreaterThan(0.01);
    expect(e.spu.voices[0].pitch).toBe(0x2000);
  });
});
