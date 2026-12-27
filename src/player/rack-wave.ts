import {LFO_PAN, LFO_RDM, LFO_TREM, LFO_VIB} from "@psx/formats/seq";
import type {Lfo} from "./driver-lfo";
import {fineSemis} from "./konami-lfo";
import type {LfoKind, RackLfo} from "./types";

export const LFO_KINDS: [LfoKind, number][] = [
  ["vib", LFO_VIB],
  ["trem", LFO_TREM],
  ["pan", LFO_PAN],
  ["rdm", LFO_RDM],
];
/** Points in a wave the rack draws. */
export const POINTS = 64;

interface Shape {
  wave: Float32Array;
  peak: number;
  len: number;
}
/** Drawn waves by the driver wave they come from. */
export const shapes = new WeakMap<object, Shape>();

/** One cycle out of a driver wave, resampled and scaled to -1..1. */
function shape(pts: ArrayLike<number>, from: number): Shape {
  let s = shapes.get(pts as object);
  if (s) return s;
  let cycles = 0;
  let peak = 1;
  for (let i = from; i < pts.length; i++) {
    if (i > from && pts[i - 1] < 0 && pts[i] >= 0) cycles++;
    peak = Math.max(peak, Math.abs(pts[i]));
  }
  const len = (pts.length - from) / Math.max(1, cycles);
  const wave = Float32Array.from(
    {length: POINTS},
    (_, k) => pts[from + Math.floor((k * len) / POINTS)] / peak,
  );
  s = {wave, peak, len};
  shapes.set(pts as object, s);
  return s;
}

const cents = (ratio: number): number => 1200 * Math.log2(ratio);

/** An AKAO or Konami LFO's peak swing, in the units RackLfo.depth names. */
function swing(kind: LfoKind, l: Lfo, peak: number): number {
  if (kind === "trem" && l.wave.fine) return (100 * (peak >> 16)) / 0x7f00;
  if (l.wave.fine) return 100 * fineSemis({...l, value: peak});
  const hi = l.depth >> 8;
  if (kind === "trem") return (hi * peak * 100) / 4194304;
  if (kind === "pan") return (hi * peak) >> 15;
  // Vibrato scales the pitch register, so measure it at the sample's own rate.
  const d = hi & 0x7f;
  const amp = Math.floor((d * (l.depth & 0x8000 ? 0x1000 : (0x1000 * 15) >> 8)) / 128);
  return cents(1 + (2 * Math.floor((amp * peak) / 65536)) / 0x1000);
}

export function channelLfo(kind: LfoKind, ch: number, l: Lfo, songTick: number): RackLfo {
  const s = shape(l.wave.pts, l.wave.loop);
  const at = l.pos - 1 - l.wave.loop;
  return {
    kind,
    ch,
    wave: s.wave,
    phase: (((at % s.len) + s.len) % s.len) / s.len,
    period: s.len * (l.wave.fine === "tick" ? songTick : Math.max(1, l.rate)),
    depth: swing(kind, l, s.peak),
    waiting: l.wait > 0,
  };
}
