import {describe, expect, test} from "bun:test";
import {renderSong} from "../src/export/render";
import {crc32, ZipWriter} from "../src/export/zip";
import {END, NOTE_OFF, NOTE_ON, PROGRAM, type SeqEvent, type Sequence} from "../src/formats/seq";
import {makeTone} from "../src/formats/vab";
import type {Bank} from "../src/player/types";
import {encodeAdpcm, sine} from "./fixtures";

const ev = (delta: number, kind: number, ch: number, a = 0, b = 0): SeqEvent => ({
  delta,
  kind,
  ch,
  a,
  b,
});

describe("stems", () => {
  test("CRC-32 matches the standard check value", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });

  test("the zip lists each entry with its size and CRC", async () => {
    const z = new ZipWriter();
    z.add("01 a.wav", new Uint8Array([1, 2, 3]));
    z.add("02 b.wav", new Uint8Array([4, 5]));
    const d = new Uint8Array(await z.blob().arrayBuffer());
    const v = new DataView(d.buffer);
    const end = d.length - 22;
    expect(v.getUint32(end, true)).toBe(0x06054b50);
    expect(v.getUint16(end + 10, true)).toBe(2);
    const cd = v.getUint32(end + 16, true);
    expect(v.getUint32(cd, true)).toBe(0x02014b50);
    expect(v.getUint32(cd + 16, true)).toBe(crc32(new Uint8Array([1, 2, 3])));
    expect(new TextDecoder().decode(d.subarray(cd + 46, cd + 54))).toBe("01 a.wav");
    expect([...d.subarray(30 + 8, 30 + 11)]).toEqual([1, 2, 3]);
  });

  test("muted renders of each channel have the same length and add up to the mix", async () => {
    const vag = encodeAdpcm(sine(28 * 200, 100, 4000), true);
    const tone = makeTone({
      vag: 1,
      center: 60,
      min: 0,
      max: 127,
      vol: 100,
      adsr1: 0x00ff,
      adsr2: 0x1fc8,
    });
    const bank: Bank = {
      name: "t",
      mvol: 127,
      programs: [{index: 0, mvol: 100, prior: 0, mode: 0, mpan: 64, tones: [tone]}],
      vagOffsets: [0, 0],
      vagSizes: [0, vag.length],
      vb: vag,
    };
    const seq: Sequence = {
      resolution: 480,
      tempo: 500000,
      beats: 4,
      byteLength: 0,
      events: [
        ev(0, PROGRAM, 0, 0),
        ev(0, PROGRAM, 1, 0),
        ev(0, NOTE_ON, 0, 60, 100),
        ev(240, NOTE_ON, 1, 67, 90),
        ev(480, NOTE_OFF, 0, 60),
        ev(240, NOTE_OFF, 1, 67),
        ev(0, END, 0),
      ],
    };
    const opts = {reverbType: 3, reverbDepth: 0x3000, reverbMode: "tone" as const, master: 1};
    const mix = await renderSong(seq, bank, opts, 5);
    const a = await renderSong(seq, bank, {...opts, mute: ~1 >>> 0}, 5);
    const b = await renderSong(seq, bank, {...opts, mute: ~2 >>> 0}, 5);
    expect([a.L.length, b.L.length]).toEqual([mix.L.length, mix.L.length]);
    let peak = 0;
    let err = 0;
    for (let i = 0; i < mix.L.length; i++) {
      peak = Math.max(peak, Math.abs(mix.L[i]));
      err = Math.max(
        err,
        Math.abs(a.L[i] + b.L[i] - mix.L[i]),
        Math.abs(a.R[i] + b.R[i] - mix.R[i]),
      );
    }
    expect(peak).toBeGreaterThan(0.01);
    expect(err).toBeLessThan(peak * 0.01);
  });
});
