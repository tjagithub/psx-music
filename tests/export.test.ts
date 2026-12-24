import {describe, expect, test} from "bun:test";
import {seqToMidi} from "../src/export/midi";
import {bankToSf2, envelopeGens, layoutSample} from "../src/export/sf2";
import {
  END,
  LOOP_END,
  LOOP_START,
  NOTE_OFF,
  NOTE_ON,
  PROGRAM,
  type SeqEvent,
  type Sequence,
} from "@psx/formats/seq";
import {makeTone} from "@psx/formats/vab";
import type {Bank} from "../src/player/types";
import {encodeAdpcm, sine} from "./fixtures";

/**
 * Reads every track of a Standard MIDI File as [tick, status, ...data] or [tick, 'meta', type,
 * text].
 */
function readSmf(d: Uint8Array) {
  const v = new DataView(d.buffer, d.byteOffset);
  const tracks: (number | string)[][][] = [];
  let p = 14;
  while (p < d.length) {
    const end = p + 8 + v.getUint32(p + 4);
    const out: (number | string)[][] = [];
    let t = 0;
    let q = p + 8;
    const vlq = () => {
      let n = 0;
      for (;;) {
        const b = d[q++];
        n = (n << 7) | (b & 0x7f);
        if (!(b & 0x80)) return n;
      }
    };
    while (q < end) {
      t += vlq();
      const s = d[q++];
      if (s === 0xff) {
        const type = d[q++];
        const len = vlq();
        out.push([t, "meta", type, new TextDecoder().decode(d.subarray(q, q + len))]);
        q += len;
      } else {
        const n = (s & 0xf0) === 0xc0 ? 1 : 2;
        out.push([t, s, ...d.subarray(q, q + n)]);
        q += n;
      }
    }
    tracks.push(out);
    p = end;
  }
  return {format: v.getUint16(8), tracks};
}

const ev = (delta: number, kind: number, ch: number, a = 0, b = 0): SeqEvent => ({
  delta,
  kind,
  ch,
  a,
  b,
});

function bank(loop = true): Bank {
  const vag = encodeAdpcm(sine(28 * 40, 56), loop);
  const tone = makeTone({
    vag: 1,
    center: 60,
    shift: 64,
    min: 40,
    max: 80,
    pbmax: 12,
    vol: 127,
    adsr1: 0x00ff,
    adsr2: 0x1fc8,
  });
  return {
    name: "test",
    mvol: 127,
    programs: [{index: 0, mvol: 127, prior: 0, mode: 0, mpan: 64, tones: [tone]}],
    vagOffsets: [0, 0],
    vagSizes: [0, vag.length],
    vb: vag,
  };
}

describe("MIDI export", () => {
  const seq: Sequence = {
    resolution: 480,
    tempo: 500000,
    beats: 4,
    byteLength: 0,
    linear: true,
    events: [
      ev(0, PROGRAM, 2, 0),
      ev(0, LOOP_START, 0),
      ev(0, NOTE_ON, 2, 60, 32),
      ev(480, NOTE_OFF, 2, 60),
      ev(0, LOOP_END, 0),
      ev(0, END, 0),
    ],
  };

  test("format 1 with a tempo track and one track per channel", () => {
    const m = readSmf(seqToMidi(seq, {title: "Song", bank: bank()}));
    expect(m.format).toBe(1);
    expect(m.tracks.length).toBe(2);
    expect(m.tracks[0]).toContainEqual([0, "meta", 3, "Song"]);
    expect(m.tracks[1][0]).toEqual([0, "meta", 3, "Channel 3"]);
  });

  test('endless loops play "loops" times; linear velocities follow the GM square law', () => {
    const m = readSmf(seqToMidi(seq, {loops: 3, bank: bank()}));
    const ons = m.tracks[1].filter((e) => e[1] === 0x92);
    expect(ons.map((e) => e[0])).toEqual([0, 480, 960]);
    expect(ons[0][3]).toBe(64);
    expect(m.tracks[0].filter((e) => e[1] === "meta" && e[2] === 6).map((e) => e[3])).toEqual([
      "loopStart",
      "loopEnd",
    ]);
  });

  test("values that are not MIDI data bytes are held to the range", () => {
    const events = [ev(0, NOTE_ON, 0, 60, 100), ev(0, NOTE_ON, 0, -3, 200), ev(9, END, 0)];
    const {tracks} = readSmf(
      seqToMidi({resolution: 48, tempo: 500_000, beats: 4, events, byteLength: 0}),
    );
    expect(tracks[1].filter((m) => m[1] === 0x90)).toEqual([
      [0, 0x90, 60, 100],
      [0, 0x90, 0, 127],
    ]);
  });

  test("the program sets the pitch-bend range from its tone", () => {
    const m = readSmf(seqToMidi(seq, {bank: bank()}));
    const cc = m.tracks[1].filter((e) => e[1] === 0xb2).map((e) => [e[2], e[3]]);
    expect(cc).toEqual([
      [101, 0],
      [100, 0],
      [6, 12],
      [38, 0],
      [101, 127],
      [100, 127],
    ]);
  });

  test("a fade writes falling channel volumes after the last pass", () => {
    const m = readSmf(seqToMidi(seq, {loops: 1, fadeSec: 2}));
    const vols = m.tracks[1].filter((e) => e[1] === 0xb2 && e[2] === 7).map((e) => e[3] as number);
    expect(vols.length).toBeGreaterThan(1);
    expect(vols.at(-1)).toBeLessThan(vols[0]);
  });
});

/** Returns the chunks of a RIFF file by id, descending into LIST chunks. */
function riff(d: Uint8Array): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
  const walk = (p: number, end: number) => {
    while (p + 8 <= end) {
      const id = String.fromCharCode(...d.subarray(p, p + 4));
      const len = new DataView(d.buffer, d.byteOffset).getUint32(p + 4, true);
      if (id === "LIST" || id === "RIFF") walk(p + 12, p + 8 + len);
      else out.set(id, d.subarray(p + 8, p + 8 + len));
      p += 8 + len + (len & 1);
    }
  };
  walk(0, d.length);
  return out;
}

describe("SoundFont export", () => {
  test("presets, zones and looped samples follow the bank", () => {
    const d = bankToSf2(bank(), {name: "Bank"});
    expect(String.fromCharCode(...d.subarray(8, 12))).toBe("sfbk");
    expect(new DataView(d.buffer).getUint32(4, true)).toBe(d.length - 8);
    const c = riff(d);
    const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
    const u32 = (b: Uint8Array, o: number) => (u16(b, o) | (u16(b, o + 2) << 16)) >>> 0;
    const phdr = c.get("phdr")!;
    expect(phdr.length / 38).toBe(3);
    expect([u16(phdr, 22), u16(phdr, 38 + 22)]).toEqual([0, 128]);
    const igen = c.get("igen")!;
    const gens = Array.from({length: igen.length / 4 - 1}, (_, i) => [
      u16(igen, i * 4),
      u16(igen, i * 4 + 2),
    ]);
    expect(gens[0]).toEqual([43, 40 | (80 << 8)]);
    const byOp = new Map(gens.map(([op, v]) => [op, v]));
    expect([byOp.get(52), byOp.get(58), byOp.get(54), byOp.get(53)]).toEqual([50, 60, 1, 0]);
    const shdr = c.get("shdr")!;
    expect(shdr.length / 46).toBe(2);
    // The loop starts at point 0, so it is played out once to start 8+ points in, then 8 wrapped points follow.
    expect([u32(shdr, 20), u32(shdr, 24), u32(shdr, 28), u32(shdr, 32), u32(shdr, 36)]).toEqual([
      0, 2248, 1120, 2240, 44100,
    ]);
    expect(c.get("smpl")!.length).toBe((2248 + 46) * 2);
  });

  test("short loops are played out to 32 points and wrap past the end", () => {
    const pcm = Int16Array.from({length: 40}, (_, i) => i);
    const {data, ls, le} = layoutSample(pcm, 28);
    expect([ls, le, data.length]).toEqual([28, 64, 72]);
    expect([...data.subarray(40, 44)]).toEqual([28, 29, 30, 31]);
    expect(data[le]).toBe(data[ls]);
  });

  test("envelope times come from the SPU envelope", () => {
    const fast = envelopeGens(0x00ff, 0x1fc8);
    expect(fast.attack).toBeLessThan(-8000);
    const slow = envelopeGens(0x50ff, 0x1fc8);
    expect(slow.attack).toBeGreaterThan(fast.attack);
    const decaying = envelopeGens(0x00f0, 0x5008);
    expect(decaying.sustain).toBe(1000);
  });
});
