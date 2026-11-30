import {describe, expect, test} from "bun:test";
import {
  END,
  LOOP_END,
  LOOP_START,
  NOP,
  NOTE_OFF,
  NOTE_ON,
  parseSeq,
  TEMPO,
} from "../src/formats/seq";
import {parseVh} from "../src/formats/vab";
import {seqToMidi} from "../src/export/midi";
import {encodeAdpcm, makeSeq, makeVab, sine} from "./fixtures";

describe("vab", () => {
  const a = encodeAdpcm(sine(280, 28));
  const b = encodeAdpcm(sine(560, 40), true);

  test("parses programs, tones and sample offsets", () => {
    const vab = makeVab(
      {
        0: [
          {vag: 1, min: 0, max: 59},
          {vag: 2, min: 60, max: 127},
        ],
        3: [{vag: 2, mode: 4}],
      },
      [a, b],
    );
    const h = parseVh(vab)!;
    expect(h.ps).toBe(2);
    expect(h.vs).toBe(2);
    expect(h.programs[0]!.tones.map((t) => t.vag)).toEqual([1, 2]);
    expect(h.programs[3]!.tones[0].mode).toBe(4);
    expect(h.vagOffsets.slice(1)).toEqual([0, a.length]);
    expect(h.vagSizes.slice(1)).toEqual([a.length, b.length]);
    expect(h.headerSize + h.bodySize).toBe(vab.length);
  });

  test("detects tone blocks indexed by program number", () => {
    const vab = makeVab({0: [{vag: 1}], 2: [{vag: 2, center: 48}]}, [a, b], false);
    const h = parseVh(vab)!;
    expect(h.programs[2]!.tones[0].center).toBe(48);
  });

  test("rejects garbage", () => {
    expect(parseVh(new Uint8Array(4096))).toBeNull();
  });
});

describe("seq", () => {
  test("Sony meta events, running status and loop markers", () => {
    const ev = [
      0x00,
      0xc0,
      0x05, // program 5
      0x00,
      0xb0,
      99,
      20,
      0x00,
      6,
      127, // loop start, infinite
      0x00,
      0x90,
      60,
      100, // note on
      0x83,
      0x60,
      60,
      0, // running status note off after 480 ticks
      0x00,
      0xff,
      0x51,
      0x07,
      0xa1,
      0x20, // tempo 500000 without length byte
      0x00,
      0xb0,
      99,
      30, // loop end
      0x00,
      0xff,
      0x2f,
    ];
    const [s] = parseSeq(makeSeq(ev));
    expect(s.resolution).toBe(480);
    const kinds = s.events.map((e) => e.kind);
    expect(kinds).toContain(LOOP_START);
    expect(kinds).toContain(LOOP_END);
    expect(kinds).toContain(NOP);
    expect(kinds.at(-1)).toBe(END);
    expect(s.events.find((e) => e.kind === LOOP_START)!.a).toBe(127);
    expect(s.events.find((e) => e.kind === NOTE_OFF)!.delta).toBe(480);
    expect(s.events.find((e) => e.kind === TEMPO)!.a).toBe(500000);
  });

  test("standard MIDI meta events with length bytes", () => {
    const ev = [
      0x00, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20, 0x00, 0x90, 64, 90, 0x60, 0x80, 64, 0, 0x00, 0xff,
      0x2f, 0x00,
    ];
    const [s] = parseSeq(makeSeq(ev));
    expect(s.events.filter((e) => e.kind === NOTE_ON).length).toBe(1);
    expect(s.events.find((e) => e.kind === TEMPO)!.a).toBe(500000);
  });

  test("SEP holds several sequences", () => {
    const body = [0x00, 0x90, 60, 100, 0x60, 0x80, 60, 0, 0x00, 0xff, 0x2f];
    const one = (id: number) => [
      0,
      id,
      0x01,
      0xe0,
      0x07,
      0xa1,
      0x20,
      4,
      2,
      0,
      0,
      0,
      body.length,
      ...body,
    ];
    const sep = new Uint8Array([0x70, 0x51, 0x45, 0x53, 0, 0, ...one(0), ...one(1)]);
    expect(parseSeq(sep).length).toBe(2);
  });

  test("MIDI export writes a valid header", () => {
    const [s] = parseSeq(makeSeq([0x00, 0x90, 60, 100, 0x60, 0x80, 60, 0, 0x00, 0xff, 0x2f]));
    const mid = seqToMidi(s);
    expect(String.fromCharCode(...mid.subarray(0, 4))).toBe("MThd");
    expect((mid[12] << 8) | mid[13]).toBe(480);
  });
});
