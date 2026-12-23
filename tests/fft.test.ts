import {describe, expect, test} from "bun:test";
import {FFT_WAVE} from "@psx/formats/fft-mod";
import {FftTrack} from "@psx/formats/fft-track";
import * as S from "@psx/formats/seq";
import {flatten} from "@psx/formats/tracks";
import {freshLfo, lfoEvent, lfoSongTick, restartLfo, volumeSwing} from "../src/player/driver-lfo";
import {fineSemis} from "../src/player/konami-lfo";
import {freshAdsr, overrideAdsr} from "../src/player/sequencer";

/** A track's events as [tick, kind, a, b], without the opening reverb switch and the end. */
function events(...bytes: number[]): number[][] {
  const d = Uint8Array.from(bytes);
  let tick = 0;
  return flatten(() => [new FftTrack(d, 0, d.length)], 48, 500000, d.length)
    .events.map((e) => [(tick += e.delta), e.kind, e.a, e.b])
    .slice(1, -1);
}

/** Runs an LFO for n song ticks from a key on; `read` gives its output. */
function run(
  set: number[][],
  n: number,
  read: (l: ReturnType<typeof freshLfo>) => number,
): number[] {
  const l = freshLfo();
  for (const [field, b] of set) lfoEvent(l, field, b);
  restartLfo(l);
  return Array.from({length: n}, () => (lfoSongTick(l), read(l)));
}

describe("FFT driver", () => {
  test("a note ends one tick early, with a fast release when another note follows", () => {
    // key 0 of octave 5 for 48 ticks, again for 48, then a rest
    expect(events(0x94, 5, 100, 6, 100, 6, 0x80, 10)).toEqual([
      [0, S.NOTE_ON, 60, 100],
      [47, S.ADSR, S.RELEASE_CUT, 6],
      [47, S.NOTE_OFF, 60, 0],
      [48, S.NOTE_ON, 60, 100],
      [95, S.NOTE_OFF, 60, 0],
    ]);
  });

  test("a tie holds the note through", () => {
    expect(events(100, 6, 0x81, 20, 0x80, 10)).toEqual([
      [0, S.NOTE_ON, 60, 100],
      [67, S.NOTE_OFF, 60, 0],
    ]);
  });

  test("an instrument change drops the envelope overrides", () => {
    const [prog, adsr] = events(0xac, 5);
    expect(prog.slice(1)).toEqual([S.PROGRAM, 5, 0]);
    expect(adsr.slice(1)).toEqual([S.ADSR, 0, 0]);
  });

  test("envelope opcodes set the fields the driver writes", () => {
    const adsr = events(0xc3, 9, 0xc6, 4, 0xc7, 8, 3, 0xc8, 5, 0xc9, 7, 0xca, 3);
    expect(adsr.map((e) => e.slice(2))).toEqual([
      [2, 9],
      [3, 4],
      [2, 8],
      [3, 3],
      [7, 5],
      [8, 7],
      [9, 3],
    ]);
    const o = freshAdsr();
    o[S.ATTACK_MODE - 1] = 5;
    o[S.SUSTAIN_MODE - 1] = 3;
    o[S.RELEASE_MODE - 1] = 7;
    expect(overrideAdsr(0x0000, 0x8000, o)).toEqual([0x8000, 0x4020]);
  });

  test("detune moves by 1/32 semitone and reaches the player as a bend", () => {
    expect(events(0xd2, 0xff)).toEqual([[0, S.BEND, -128, 0]]);
  });

  test("vibrato waits, then swings by a quarter of the depth squared", () => {
    const wave = FFT_WAVE + S.LFO_VIB * 65536 + 4 * 256 + 8;
    const out = run(
      [
        [S.LFO_DELAY, 2],
        [S.LFO_ON, wave],
      ],
      18,
      (l) => fineSemis(l) * 256,
    );
    expect(out).toEqual([0, 0, 4, 8, 12, 16, 12, 8, 4, 0, -4, -8, -12, -16, -12, -8, -4, 0]);
  });

  test("a fade-in raises the wave step by step", () => {
    const wave = FFT_WAVE + S.LFO_VIB * 65536 + 1 * 256 + 32;
    const out = run(
      [
        [S.LFO_ON, wave],
        [S.LFO_RAMP, 64],
      ],
      6,
      (l) => Math.round(fineSemis(l) * 256),
    );
    expect(out).toEqual([64, 0, -192, 0, 256, 0]);
  });

  test("tremolo dips the volume by its depth and comes back", () => {
    const wave = FFT_WAVE + S.LFO_TREM * 65536 + 5 * 256 + 20;
    const out = run([[S.LFO_ON, wave]], 10, (l) => Math.round(volumeSwing(l)));
    expect(out).toEqual([-4, -8, -12, -16, -20, -16, -12, -8, -4, 0]);
  });
});
