import {describe, expect, test} from "bun:test";
import {parseAkaoSeq} from "@psx/formats/akao";
import {parseVh} from "@psx/formats/vab";
import {
  END,
  GLIDE,
  LFO,
  LFO_DELAY,
  LFO_DEPTH,
  LFO_OFF,
  LFO_ON,
  LFO_PAN,
  LFO_RATE,
  LFO_SLIDE,
  LFO_TREM,
  LFO_VIB,
  NOTE_OFF,
  NOTE_ON,
  REVERB_DEPTH,
  type SeqEvent,
  type Sequence,
  SLUR,
} from "@psx/formats/seq";
import {freshLfo, lfoEvent, panSwing, tremolo, WAVES} from "../src/player/driver-lfo";
import {Engine} from "../src/player/engine";
import type {Bank} from "../src/player/types";
import {encodeAdpcm, makeVab, sine} from "./fixtures";

/** One-track AKAO v2 sequence. */
function song(track: number[]): Sequence {
  const d = [
    0x41,
    0x4b,
    0x41,
    0x4f,
    7,
    0,
    (0x12 + track.length) & 0xff,
    (0x12 + track.length) >> 8,
    0,
    0,
    0x98,
    0x02,
    0x24,
    0x15,
    0x43,
    0x47,
    1,
    0,
    0,
    0,
  ];
  while (d.length < 0x22) d.push(0);
  const s = parseAkaoSeq(Uint8Array.from([...d, ...track]), 0);
  if (!s) throw new Error("not parsed");
  expect(s.unknown).toEqual([]);
  return s.seq;
}

/** Events with absolute ticks. */
function ticks(seq: Sequence, kinds: number[]): [number, number, number, number][] {
  let t = 0;
  return seq.events.flatMap(
    (e) => (
      (t += e.delta),
      kinds.includes(e.kind) ? [[t, e.kind, e.a, e.b] as [number, number, number, number]] : []
    ),
  );
}

const C = 0x03;
const D = 2 * 11 + 3;
const E = 4 * 11 + 3;
const REST = 0x8f + 3;

const depthOp = (v: number) => [0xfc, 0x02, v & 0xff, v >> 8];

describe("AKAO reverb depth", () => {
  test("a time signature or bar number is not a depth", () => {
    const marks = [0xfc, 0x15, 0x30, 4, 0xfc, 0x16, 1, 0];
    expect(song([0xa5, 4, ...marks, ...depthOp(0x2000), C, 0xa0]).reverb?.depth).toBe(0x2000);
    expect(song([0xa5, 4, ...marks, C, 0xa0]).reverb?.depth).toBe(0x4000);
  });

  test("a depth the song never changes is no event", () => {
    const seq = song([0xa5, 4, C, ...depthOp(0x2000), D, ...depthOp(0x2000), E, 0xa0]);
    expect(seq.reverb?.depth).toBe(0x2000);
    expect(ticks(seq, [REVERB_DEPTH])).toEqual([]);
    expect(ticks(seq, [NOTE_ON]).map(([t]) => t)).toEqual([0, 24, 48]);
  });

  test("a changed depth plays, scales with the user's, and a stop goes back to the first", () => {
    const seq = song([0xa5, 4, ...depthOp(0x2000), C, ...depthOp(0x1000), D, E, 0xa0]);
    expect(ticks(seq, [REVERB_DEPTH])).toEqual([
      [0, REVERB_DEPTH, 0x2000, 0],
      [24, REVERB_DEPTH, 0x1000, 0],
    ]);
    const e = new Engine();
    const depth = () => e.spu.reverb.depth;
    e.handle({t: "opts", reverbType: 4, reverbDepth: 0x2000});
    e.handle({t: "load", seq, bank: null});
    expect(depth()).toBe(0x2000);
    const sec = (30 * seq.tempo) / seq.resolution / 1e6;
    e.handle({t: "seek", sec});
    expect(depth()).toBe(0x1000);
    e.handle({t: "opts", reverbDepth: 0x3000});
    expect(depth()).toBe(0x1800);
    e.handle({t: "stop"});
    expect(depth()).toBe(0x3000);
  });
});

describe("AKAO events", () => {
  test("legato: CC slurs the notes after the next one; CD ends it at the note before", () => {
    const seq = song([0xa5, 4, 0xcc, C, D, E, 0xcd, C, REST, 0xa0]);
    expect(ticks(seq, [NOTE_ON, NOTE_OFF, SLUR]).map(([t, k, a]) => [t, k, a])).toEqual([
      [0, NOTE_ON, 48],
      [24, SLUR, 0],
      [24, NOTE_OFF, 48],
      [24, NOTE_ON, 50],
      [48, SLUR, 0],
      [48, NOTE_OFF, 50],
      [48, NOTE_ON, 52],
      [70, NOTE_OFF, 52],
      [72, NOTE_ON, 48],
      [94, NOTE_OFF, 48],
    ]);
  });

  test("0x83 (the last B) is a note, not a tie", () => {
    const seq = song([0xa5, 4, 0x83, 0xa0]);
    expect(ticks(seq, [NOTE_ON]).map(([, , a]) => a)).toEqual([59]);
  });

  test("vibrato, tremolo and auto-pan events", () => {
    const seq = song([
      0xb4,
      96,
      1,
      6,
      0xb5,
      10,
      0xb8,
      0,
      0,
      5,
      0xb9,
      120,
      0xbc,
      12,
      1,
      0xbd,
      10,
      0xdd,
      36,
      0,
      C,
      0xb6,
      0xa0,
    ]);
    const at = (t: number, f: number): number => t * 8 + f;
    expect(ticks(seq, [LFO]).map(([t, , a, b]) => [t, a, b])).toEqual([
      [0, at(LFO_VIB, LFO_DELAY), 96],
      [0, at(LFO_VIB, LFO_RATE), 1],
      [0, at(LFO_VIB, LFO_ON), 6],
      [0, at(LFO_VIB, LFO_DEPTH), 10 << 8],
      [0, at(LFO_TREM, LFO_DELAY), 0],
      [0, at(LFO_TREM, LFO_RATE), 256],
      [0, at(LFO_TREM, LFO_ON), 5],
      [0, at(LFO_TREM, LFO_DEPTH), 120 << 8],
      [0, at(LFO_PAN, LFO_RATE), 12],
      [0, at(LFO_PAN, LFO_ON), 1],
      [0, at(LFO_PAN, LFO_DEPTH), 10 << 7],
      [0, at(LFO_VIB, LFO_SLIDE), 36 * 0x10000],
      [24, at(LFO_VIB, LFO_OFF), 0],
    ]);
  });

  test("A4 pitch slide starts at the next note or tie; a rest keeps it waiting; length 0 means 256", () => {
    const TIE = 0x84 + 3;
    const seq = song([0xa5, 4, 0xa4, 72, 0xfe, C, 0xa4, 0, 12, TIE, 0xa4, 4, 1, REST, D, 0xa0]);
    expect(ticks(seq, [NOTE_ON, GLIDE])).toEqual([
      [0, NOTE_ON, 48, 127],
      [0, GLIDE, -2, 72],
      [24, GLIDE, 12, 256],
      [72, NOTE_ON, 50, 127],
      [72, GLIDE, 1, 4],
    ]);
  });

  test("waves: fade-in cycles, loop points, and the 39-point sine", () => {
    expect([...WAVES[0].pts]).toEqual([8191, -8191, 16383, -16383, 24575, -24575, 32767, -32767]);
    expect(WAVES[0].loop).toBe(6);
    expect([...WAVES[3].pts]).toEqual([32767, 0]);
    expect([...WAVES[9].pts]).toEqual([
      0, 8191, 16383, 24575, 32767, 24575, 16383, 8191, 0, -8191, -16383, -24575, -32767, -24575,
      -16383, -8191,
    ]);
    expect(WAVES[7].pts.length).toBe(39);
    expect(WAVES[7].pts[9]).toBe(32767);
    // Values the FF7 driver's table holds: a rough sine.
    for (const [k, v] of [
      [1, 5123],
      [3, 19252],
      [20, -5072],
      [29, -32768],
    ])
      expect(Math.abs(WAVES[7].pts[k] - v)).toBeLessThan(64);
    expect([WAVES[6].pts.length, WAVES[6].loop, WAVES[6].pts[9]]).toEqual([156, 117, 8191]);
    expect([WAVES[11].pts.length, WAVES[11].pts[5]]).toEqual([20, 32767]);
  });

  test("tremolo and auto-pan scale with depth", () => {
    const l = freshLfo();
    lfoEvent(l, LFO_ON, 1);
    lfoEvent(l, LFO_DEPTH, 64 << 8);
    l.value = -32767;
    expect(tremolo(l)).toBeCloseTo(0.5, 3);
    lfoEvent(l, LFO_DEPTH, 20 << 7);
    expect(panSwing(l)).toBe(-10);
  });
});

const vab = makeVab({0: [{vag: 1}]}, [encodeAdpcm(sine(28 * 64, 56), true)]);
const h = parseVh(vab)!;
const bank: Bank = {
  name: "t",
  mvol: h.mvol,
  programs: h.programs,
  vagOffsets: h.vagOffsets,
  vagSizes: h.vagSizes,
  vb: vab.subarray(h.headerSize),
};
const ev = (delta: number, kind: number, a = 0, b = 0): SeqEvent => ({delta, kind, ch: 0, a, b});

/**
 * Plays events at 120 bpm, 48 ticks a quarter (one tick = 1/96 s); returns the engine after each 64
 * samples.
 */
function play(events: SeqEvent[], samples: number, look: (e: Engine, at: number) => void): void {
  const seq: Sequence = {
    resolution: 48,
    tempo: 500000,
    beats: 0,
    events,
    byteLength: 0,
    linear: true,
    driverHz: 240,
  };
  const e = new Engine();
  e.handle({t: "load", seq, bank});
  e.handle({t: "play"});
  const L = new Float32Array(64);
  const R = new Float32Array(64);
  for (let at = 0; at < samples; at += 64) {
    e.render(L, R, 0, 64);
    look(e, at + 64);
  }
}

const vib = (delay: number): SeqEvent[] => [
  ev(0, LFO, LFO_VIB * 8 + LFO_RATE, 1),
  ev(0, LFO, LFO_VIB * 8 + LFO_DELAY, delay),
  ev(0, LFO, LFO_VIB * 8 + LFO_ON, 1),
  ev(0, LFO, LFO_VIB * 8 + LFO_DEPTH, 127 << 8),
  ev(0, NOTE_ON, 60, 127),
  ev(96, NOTE_OFF, 60),
  ev(0, END),
];

describe("AKAO effects in the sequencer", () => {
  test("square vibrato swings the pitch register: rises double", () => {
    const seen: number[] = [];
    play(vib(0), 8192, (e) => seen.push(e.spu.voices.find((v) => v.on)?.pitch ?? 0));
    const base = seen[0];
    const amp = Math.floor((127 * Math.floor((base * 15) / 256)) / 128);
    const up = Math.floor((amp * 32767) / 65536);
    const down = Math.floor((amp * -32767) / 65536);
    expect([...new Set(seen)].sort()).toEqual([base, base + 2 * up, base + down].sort());
  });

  test("the delay counts song ticks from the note", () => {
    const pitches: [number, number][] = [];
    play(vib(24), 44100 * 0.5, (e, at) =>
      pitches.push([at / 44100, e.spu.voices.find((v) => v.on)?.pitch ?? 0]),
    );
    const base = pitches[0][1];
    expect(pitches.filter(([t]) => t < 0.24).every(([, p]) => p === base)).toBe(true);
    expect(pitches.some(([t, p]) => t > 0.26 && p !== base)).toBe(true);
  });

  test("a pitch slide glides the held note in song ticks and holds; a second one starts where it is; a new note starts clean", () => {
    const events = [
      ev(0, NOTE_ON, 60, 127),
      ev(0, GLIDE, -12, 24),
      ev(48, GLIDE, 12, 24),
      ev(48, NOTE_OFF, 60),
      ev(0, NOTE_ON, 60, 127),
      ev(24, NOTE_OFF, 60),
      ev(0, END),
    ];
    const seen: [number, number][] = [];
    play(events, 44100 * 1.24, (e, at) => {
      const v = e.spu.voices
        .filter((x) => x.on && x.keyed)
        .sort((a, b) => b.startedAt - a.startedAt)[0];
      seen.push([at / 44100, v?.pitch ?? 0]);
    });
    const base = seen[0][1];
    const at = (lo: number, hi: number): number[] => [
      ...new Set(seen.filter(([t]) => t > lo && t < hi).map(([, p]) => p)),
    ];
    // Linear in pitch-register units: halfway through, three quarters of the start pitch.
    for (const p of at(0.124, 0.13)) expect(Math.abs(p - 0.75 * base)).toBeLessThan(base / 40);
    expect(at(0.27, 0.49)).toEqual([base / 2]);
    for (const p of at(0.624, 0.63)) expect(Math.abs(p - 0.75 * base)).toBeLessThan(base / 40);
    expect(at(0.76, 0.99)).toEqual([base]);
    expect(at(1.01, 1.23)).toEqual([base]);
  });

  test("a slur moves the sounding voice to the new note without a key on", () => {
    const events = [
      ev(0, NOTE_ON, 60, 127),
      ev(24, SLUR),
      ev(0, NOTE_OFF, 60),
      ev(0, NOTE_ON, 62, 127),
      ev(24, NOTE_OFF, 62),
      ev(0, END),
    ];
    let first: unknown = null;
    let after = null as {voice: unknown; on: number; note: number} | null;
    play(events, 44100 * 0.4, (e, at) => {
      const on = e.spu.voices.filter((v) => v.on);
      if (at <= 4096 && !first) first = on[0];
      if (at > 12000 && at < 14000) after = {voice: on[0], on: on.length, note: on[0].note};
    });
    expect(after).toEqual({voice: first, on: 1, note: 62});
  });
});
