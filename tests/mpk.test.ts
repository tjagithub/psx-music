import {describe, expect, test} from "bun:test";
import {parseMpk, parseMpkMidi} from "@psx/formats/mpk";
import {LOOP_END, LOOP_START, NOTE_OFF, NOTE_ON} from "@psx/formats/seq";
import {Library} from "../src/library/library";
import {scanFile} from "@psx/scan/files";
import {encodeAdpcm, sine} from "./fixtures";

const sample = encodeAdpcm(sine(28 * 100, 50));

/**
 * Track 1: program, reverb NRPNs, a forever loop that calls one note twice, then the subroutine
 * after end of track.
 */
function midi(): Uint8Array {
  const t1: number[] = [
    0, 0xc0, 0, 0, 0xb0, 99, 16, 0, 0xb0, 98, 15, 0, 0xb0, 6, 4, 0, 0xb0, 99, 16, 0, 0xb0, 98, 16,
    0, 0xb0, 6, 24,
  ];
  t1.push(0, 0xb0, 99, 20, 0, 0xb0, 6, 127);
  const calls = [t1.length, t1.length + 4];
  t1.push(0, 0xf5, 0, 0, 0, 0xf5, 0, 0, 0, 0xb0, 99, 30, 0, 0xff, 0x2f, 0);
  const sub = t1.length;
  t1.push(0, 0x90, 60, 100, 0x83, 0x60, 0x80, 60, 0, 0xf6);
  for (const c of calls) {
    const off = sub - (c + 4);
    t1[c + 2] = (off >> 8) & 0xff;
    t1[c + 3] = off & 0xff;
  }
  const t0 = [0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20, 0, 0xff, 0x2f, 0];
  const chunk = (b: number[]) => [
    0x4d,
    0x54,
    0x72,
    0x6b,
    0,
    0,
    b.length >> 8,
    b.length & 0xff,
    ...b,
  ];
  return new Uint8Array([
    0x4d,
    0x54,
    0x68,
    0x64,
    0,
    0,
    0,
    6,
    0,
    1,
    0,
    2,
    0x01,
    0xe0,
    ...chunk(t0),
    ...chunk(t1),
  ]);
}

function le(d: Uint8Array, o: number, v: number, n = 4): void {
  for (let i = 0; i < n; i++) d[o + i] = (v >>> (8 * i)) & 0xff;
}

/** HMPK block: one program with one tone, the MIDI at 0x800 and the sample body after it. */
function block(id: number, body = sample): Uint8Array {
  const m = midi();
  const d = new Uint8Array(0x1000 + 0x800);
  d.set([0x68, 0x4d, 0x50, 0x4b, id, 0xf0, 0, 1]);
  le(d, 14, m.length, 2);
  le(d, 16, body.length);
  d.set([1, 0xff, 0x7f, 0x40], 0x14);
  d.set([1, 32, 0, 120, 60, 64, 0, 0, 0, 127, 0, 12], 0x18);
  le(d, 0x18 + 12, 0x80ff, 2);
  le(d, 0x18 + 14, 0x5fc8, 2);
  d.set(m, 0x800);
  d.set(body, 0x1000);
  return d;
}

describe("Square hMPK + MIDI (Parasite Eve 2)", () => {
  test("bank fields and layout", () => {
    const m = parseMpk(block(7), 0);
    expect(m).toMatchObject({songId: 7, midiOff: 0x800, bodyOff: 0x1000});
    expect(m?.bank.programs[0]?.tones[0]).toMatchObject({
      min: 0,
      max: 127,
      center: 60,
      shift: 64,
      vol: 120,
      pan: 32,
      mode: 4,
      pbmin: 2,
      pbmax: 12,
      adsr1: 0x80ff,
    });
  });

  test("calls, returns, velocity-less note-offs, loops and the song reverb", () => {
    const d = block(7);
    const s = parseMpkMidi(d, 0x800);
    expect(s?.reverb).toEqual({type: 4, depth: 24 << 8});
    const ev =
      s?.events.filter((e) => [NOTE_ON, NOTE_OFF, LOOP_START, LOOP_END].includes(e.kind)) ?? [];
    expect(ev.map((e) => [e.kind, e.delta])).toEqual([
      [LOOP_START, 0],
      [NOTE_ON, 0],
      [NOTE_OFF, 480],
      [NOTE_ON, 0],
      [NOTE_OFF, 480],
      [LOOP_END, 0],
    ]);
  });

  test("events play on their MIDI channel: a controller-only track drives another track's channel", () => {
    const chunk = (b: number[]) => [
      0x4d,
      0x54,
      0x72,
      0x6b,
      0,
      0,
      b.length >> 8,
      b.length & 0xff,
      ...b,
    ];
    const t0 = [0, 0xff, 0x2f, 0];
    const t1 = [0, 0xc4, 3, 0, 0x94, 60, 100, 0x83, 0x60, 0x84, 60, 0, 0xff, 0x2f, 0];
    const t2 = [0, 0xb4, 10, 16, 0, 0xe4, 0, 0x50, 0, 0xff, 0x2f, 0];
    const d = new Uint8Array([
      0x4d,
      0x54,
      0x68,
      0x64,
      0,
      0,
      0,
      6,
      0,
      1,
      0,
      3,
      0x01,
      0xe0,
      ...chunk(t0),
      ...chunk(t1),
      ...chunk(t2),
    ]);
    const s = parseMpkMidi(d, 0);
    expect(
      new Set(
        s?.events
          .filter(
            (e) => e.kind !== LOOP_START && e.kind !== LOOP_END && e.b !== undefined && e.ch !== 0,
          )
          .map((e) => e.ch),
      ),
    ).toEqual(new Set([4]));
    expect(s?.events.filter((e) => e.ch === 1 || e.ch === 2).length).toBe(0);
  });

  test("a track that is cut inside a message ends there", () => {
    const whole = [0, 0x90, 60, 100, 0x83, 0x60, 0x80, 60];
    const track = [...whole, 0, 0x90, 62];
    const head = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, 1, 0x01, 0xe0];
    const d = new Uint8Array([...head, 0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, track.length, ...track]);
    const s = parseMpkMidi(d, 0)!;
    expect(s.events.filter((e) => e.kind === NOTE_ON)).toHaveLength(1);
    expect(s.events.every((e) => Number.isFinite(e.a + e.b))).toBe(true);
  });

  test("scan pairs each song with its block; a partial bank borrows its twin", async () => {
    const disc = new Uint8Array([...block(7), ...block(9, sample.subarray(0, 8))]);
    const r = await scanFile(new File([disc], "STAGE0.CDF"), [], () => {});
    expect(r.banks).toHaveLength(1);
    expect(r.seqs.map((s) => [s.title, s.tag])).toEqual([
      ["BGM 7", 0],
      ["BGM 9", 0],
    ]);
    const lib = new Library();
    lib.add("STAGE0.CDF", r.kind, r);
    expect(lib.songs.every((s) => s.bankId === lib.banks[0].id)).toBe(true);
  });
});
