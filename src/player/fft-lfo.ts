import {FFT_WAVE} from "@psx/formats/fft-mod";
import {LFO_TREM} from "@psx/formats/seq";

// Final Fantasy Tactics' driver LFOs, from the game's code (docs/square-fft.md). One wave point is
// one song tick, in 16.16 units: 1/256 semitones of pitch, or volume where 0x7f00 is full.

export interface TickWave {
  pts: Int32Array;
  loop: number;
  fine: "tick";
}

/** Pitch: a triangle around 0 whose height goes with the square of the depth byte. */
function triangle(period: number, depth: number): TickWave {
  const step = Math.trunc((depth * Math.abs(depth) * 0x4000) / period);
  const pts = Array.from({length: period * 5}, (_, k) => {
    const n = k + 1;
    const up = n <= period ? n : n <= period * 3 ? 2 * period - n : n - 4 * period;
    return up * step;
  });
  return {pts: Int32Array.from(pts), loop: period, fine: "tick"};
}

/** Volume: from 0 down by the depth, in volume steps, and back up. */
function dip(period: number, depth: number): TickWave {
  const step = Math.trunc((-depth * 0x1000000) / period);
  const pts = Array.from(
    {length: period * 2},
    (_, k) => Math.min(k + 1, 2 * period - k - 1) * step,
  );
  return {pts: Int32Array.from(pts), loop: 0, fine: "tick"};
}

/** The wave for an LFO_ON value (see FFT_WAVE). */
export function tickWave(b: number): TickWave {
  const v = b - FFT_WAVE;
  const depth = (v << 24) >> 24;
  return (v >> 16 === LFO_TREM ? dip : triangle)((v >> 8) & 0xff, depth);
}
