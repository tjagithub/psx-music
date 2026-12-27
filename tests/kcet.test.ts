import {describe, expect, test} from "bun:test";
import {KdtTrack} from "@psx/formats/kdt";
import {meterOf} from "@psx/formats/meter";
import * as S from "@psx/formats/seq";
import {buildTimeline} from "@psx/formats/timeline";
import {flatten} from "@psx/formats/tracks";
import type {Tone} from "@psx/formats/vab";
import {Engine} from "../src/player/engine";
import {Kcet} from "../src/player/kcet";
import {ToneEdits} from "../src/player/kcet-tones";
import type {Bank} from "../src/player/types";

/** Controllers and notes with deltas in ticks at 480 a quarter. */
function song(...items: [delta: number, cmd: number, value: number][]): S.Sequence {
  const d: number[] = [];
  for (const [t, cmd, v] of items) d.push(0x80 | (t >> 7), t & 0x7f, cmd, v);
  const make = () => [new KdtTrack(Uint8Array.from(d), 0, d.length, 0, {depth: 0})];
  return flatten(make, 480, 500000, d.length);
}
const cc = (n: number): number => 0x80 | n;

/** What a note adds to its pitch over n updates, in 1/128 semitones. */
function pitch(set: [number, number][], n: number): number[] {
  const k = new Kcet();
  for (const [c, v] of set) k.control(0, c, v);
  k.noteOn(0, 0, 60);
  return Array.from({length: n}, () => (k.tick(), k.semis(0, 0) * 128));
}

describe("KCET driver", () => {
  test("a note the user tries sounds, though the driver has no channel for it", () => {
    const t = {min: 0, max: 127, vag: 0, vol: 127, pan: 64, center: 60, shift: 0, mode: 0};
    const tone = {...t, pbmin: 2, pbmax: 2, adsr1: 0x000f, adsr2: 0x1fc0};
    const bank = {
      name: "t",
      mvol: 127,
      vagOffsets: [0],
      vagSizes: [32],
      vb: new Uint8Array(32),
      programs: [{mvol: 127, mpan: 64, tones: [tone]}],
    } as unknown as Bank;
    const e = new Engine();
    e.handle({t: "load", seq: {...song(), kcet: true}, bank});
    e.handle({t: "audition", bank});
    e.handle({t: "note", on: true, prog: 0, note: 60, vel: 100});
    expect(e.spu.voices.filter((v) => v.on).map((v) => v.note)).toEqual([60]);
  });

  test("a wait too long for 31 bits, as in a damaged song, does not go back in time", () => {
    const d = Uint8Array.of(0, 60, 100, 0x8f, 0xff, 0xff, 0xff, 0x7f, 60, 0);
    const s = flatten(() => [new KdtTrack(d, 0, d.length, 0, {depth: 0})], 480, 500000, d.length);
    expect(s.events.map((e) => e.delta)).toEqual([0, 2 ** 32 - 1, 0]);
  });

  test("vibrato waits twice the delay, then swings by twice the depth", () => {
    // phase steps of 64: top, middle, bottom, middle
    const set: [number, number][] = [
      [20, 1],
      [21, 64],
      [22, 12],
    ];
    expect(pitch(set, 6).map((x) => x + 0)).toEqual([0, 0, 24, 0, -24, 0]);
  });

  test("a fade-in grows the vibrato in equal steps", () => {
    const set: [number, number][] = [
      [21, 64],
      [22, 16],
      [23, 4],
    ];
    // 256 / 4 = 64 a step; the wave is at its ends on odd updates
    expect(pitch(set, 5).map((x) => x + 0)).toEqual([8, 0, -24, 0, 32]);
  });

  test("CC1 sets a triangle's depth and CC2 its rate, going down first", () => {
    const set: [number, number][] = [
      [2, 4],
      [1, 8],
    ];
    expect(pitch(set, 5).map((x) => x + 0)).toEqual([-16, 0, 16, 0, -16]);
  });

  test("random pitch steps through the driver's table", () => {
    const set: [number, number][] = [
      [13, 127],
      [14, 4],
    ];
    expect(pitch(set, 3)).toEqual([-97, 60, -78]);
  });

  test("tremolo adds to both sides and leaves a silent side silent", () => {
    const k = new Kcet();
    k.control(0, 26, 64);
    k.control(0, 27, 64);
    k.noteOn(0, 0, 60);
    k.tick();
    const [l, r] = k.volume(0, 0, 0.25, 0);
    expect(l).toBeCloseTo(0.25 + 4096 / 15507, 5);
    expect(r).toBe(0);
  });

  test("portamento slides from the last key in time / 4 updates", () => {
    const k = new Kcet();
    k.control(0, 5, 16);
    k.noteOn(0, 0, 60);
    k.noteOn(1, 0, 64);
    const seen = Array.from({length: 5}, () => (k.tick(), k.semis(1, 0)));
    expect(seen).toEqual([-3, -2, -1, 0, 0]);
    k.noteOn(1, 0, 62);
    expect(k.semis(1, 0)).toBe(2);
  });

  test("a mono channel keeps its voice; CC15 inverts the right side", () => {
    const k = new Kcet();
    k.noteOn(3, 0, 60);
    expect(k.monoVoice(0)).toBe(-1);
    k.control(0, 126, 1);
    expect([k.monoVoice(0), k.held(3)]).toEqual([3, true]);
    k.noteOff(0, 60);
    expect(k.held(3)).toBe(false);
    k.control(0, 15, 127);
    const [l, r] = k.volume(3, 0, 0.5, 0.5);
    expect(l).toBeCloseTo(0.5, 5);
    expect(r).toBeCloseTo(-0.5, 5);
  });

  test("tone edits change one tone or all, and can be put back", () => {
    const tone = {min: 0, max: 127, adsr1: 0x80ff, adsr2: 0x5fc0} as Tone;
    const prog = {index: 0, mvol: 127, prior: 0, mode: 0, mpan: 64, tones: [tone, {...tone}]};
    const e = new ToneEdits();
    e.edit(prog, 1 * 32 + 11, 127 - 0x50);
    e.edit(prog, 16 * 32 + 4, 127);
    expect(e.tones(prog).map((t) => [t.adsr1, t.adsr2])).toEqual([
      [0x00ff, 0x5fc0],
      [0x00ff, 0x5fc0 | 0x20 | (0x50 >> 3)],
    ]);
    e.restore();
    expect(e.tones(prog).map((t) => t.adsr1)).toEqual([0x80ff, 0x80ff]);
    expect(tone.adsr1).toBe(0x80ff);
  });

  test("CC118 gives the bars: a pickup, then a change of meter", () => {
    const beats = Array.from({length: 11}, (): [number, number, number] => [480, 60, 100]);
    const seq = song([0, cc(118), 4], [480, cc(118), 16], [1920, cc(118), 12], ...beats);
    const m = meterOf(seq);
    expect(m).toMatchObject({beat: 480, perBar: 3, note: 4, guessed: false});
    expect(m.sections).toEqual([
      {tick: 0, len: 480, bar: 0},
      {tick: 480, len: 1920, bar: 1},
      {tick: 2400, len: 1440, bar: 2},
    ]);
  });

  test("a lone CC118 of 16 is the default: only a loop that needs 4/4 beats the guess", () => {
    const beats = (bars: number): S.SeqEvent[] =>
      Array.from({length: bars * 3}, (_, k) => ({
        delta: k ? 480 : 0,
        kind: S.NOTE_ON,
        ch: 0,
        a: k % 3 ? 72 : 36,
        b: 100,
      }));
    const at = (kind: number, delta = 0, a = 0): S.SeqEvent => ({delta, kind, ch: 0, a, b: 0});
    const loop = (bars: number): S.Sequence => ({
      resolution: 480,
      tempo: 500000,
      beats: 0,
      byteLength: 0,
      events: [at(S.BAR, 0, 1920), at(S.LOOP_START), ...beats(bars), at(S.LOOP_END, 480)],
    });
    expect(meterOf(loop(18))).toMatchObject({perBar: 3, guessed: true});
    // 17 bars of 3 and a beat more are 52 beats: 13 bars of 4
    const odd = loop(17);
    odd.events.at(-1)!.delta = 960;
    expect(meterOf(odd)).toMatchObject({perBar: 4, guessed: true});
  });

  test("bars go on from the same place after a loop", () => {
    const e = (delta: number, kind: number, a = 0, b = 0): S.SeqEvent => ({
      delta,
      kind,
      ch: 0,
      a,
      b,
    });
    const events = [
      e(0, S.BAR, 1440),
      e(480, S.LOOP_START),
      e(0, S.NOTE_ON, 60, 100),
      e(1450, S.LOOP_END),
      e(0, S.END),
    ];
    const seq = {resolution: 480, tempo: 500000, beats: 0, byteLength: 0, events};
    const s = buildTimeline(seq, 2, 0).meter.sections ?? [];
    expect(s.slice(0, 2).map((x) => [x.tick, x.bar])).toEqual([
      [0, 1],
      [1450, 2],
    ]);
  });
});
