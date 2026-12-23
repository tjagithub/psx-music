import {LFO_PAN, LFO_RDM, LFO_TREM, LFO_VIB} from "@psx/formats/seq";
import type {Voice} from "@psx/spu/voice";
import type {Lfo} from "./driver-lfo";
import {fineSemis} from "./konami-lfo";
import {triangle} from "./kcet";
import {CHANNELS, type Sequencer} from "./sequencer";
import type {LfoKind, RackEnv, RackLfo, RackSnapshot} from "./types";

export const LFO_KINDS: [LfoKind, number][] = [
  ["vib", LFO_VIB],
  ["trem", LFO_TREM],
  ["pan", LFO_PAN],
  ["rdm", LFO_RDM],
];
const POINTS = 64;

interface Shape {
  wave: Float32Array;
  peak: number;
  len: number;
}
const shapes = new WeakMap<object, Shape>();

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

function channelLfo(kind: LfoKind, ch: number, l: Lfo, songTick: number): RackLfo {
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

/** The tone-table vibrato (SSsq, FFT): 240 phase steps over a 64-byte wave centred on 0x80. */
function voiceVibrato(v: Voice, w: Uint8Array): RackLfo {
  let s = shapes.get(w);
  if (!s) {
    const wave = Float32Array.from(
      {length: POINTS},
      (_, k) => (w[Math.floor((k * 60) / POINTS)] - 128) / 128,
    );
    s = {wave, peak: Math.max(...w.subarray(0, 60)), len: 60};
    shapes.set(w, s);
  }
  const d = v.lfoDepth;
  const top = ((Math.floor((s.peak * d) / 255) - ((d + 1) >> 1)) >> 2) / 16;
  return {
    kind: "vib",
    ch: v.ch,
    wave: s.wave,
    phase: v.lfoPhase / 240,
    period: 240 / Math.max(1, v.lfoRate),
    depth: 100 * top,
    waiting: false,
  };
}

const TRIANGLE = Float32Array.from({length: POINTS}, (_, k) => triangle((k * 256) / POINTS) / 128);
/** A KCET voice's vibrato and tremolo, at their full depth. */
function kcetLfos(seqr: Sequencer, v: Voice): RackLfo[] {
  const w = seqr.kcet?.waves(v.index);
  if (!w) return [];
  const one = (kind: "vib" | "trem", depth: number): RackLfo[] => {
    const {phase, rate, wait, delay} = w[kind];
    if (!w[kind].depth) return [];
    const at = {phase: phase / 256, period: 256 / Math.max(1, rate), waiting: wait < delay};
    return [{kind, ch: v.ch, wave: TRIANGLE, depth, ...at}];
  };
  return [...one("vib", (100 * w.vib.depth) / 1024), ...one("trem", (50 * w.trem.depth) / 0x3fff)];
}

/** What every unit does now on the sounding channels; songTick is a song tick in driver ticks. */
export function rackState(seqr: Sequencer, songTick = 1): RackSnapshot {
  const voices = seqr.spu.voices.filter((v) => v.on && v.tone && v.ch >= 0 && v.ch < CHANNELS);
  const live = [...new Set(voices.map((v) => v.ch))].sort((a, b) => a - b);
  const lfos: RackLfo[] = [];
  for (const ch of live) {
    for (const [kind, i] of LFO_KINDS) {
      const l = seqr.ch[ch].lfo[i];
      if (l.on) lfos.push(channelLfo(kind, ch, l, songTick));
    }
    const v = voices.find((x) => x.ch === ch && x.lfoWave && x.lfoDepth);
    if (v?.lfoWave) lfos.push(voiceVibrato(v, v.lfoWave));
    const last = voices.filter((x) => x.ch === ch).sort((a, b) => b.startedAt - a.startedAt)[0];
    if (seqr.kcet) lfos.push(...kcetLfos(seqr, last));
  }
  const envs = new Map<string, RackEnv>();
  for (const v of voices) {
    const key = v.adsr1 + ":" + v.adsr2;
    const e = envs.get(key) ?? {adsr1: v.adsr1, adsr2: v.adsr2, channels: [], level: 0};
    if (!e.channels.includes(v.ch)) e.channels.push(v.ch);
    e.level = Math.max(e.level, v.env.level / 32767);
    envs.set(key, e);
  }
  const rv = seqr.spu.reverb;
  return {
    reverb: {
      preset: rv.preset,
      depth: rv.depth,
      mode: seqr.reverbMode,
      channels: live.filter((ch) => voices.some((v) => v.ch === ch && v.reverb)),
    },
    lfos,
    envs: [...envs.values()],
    slides: live.filter(
      (ch) => seqr.kcet?.sliding(ch) || voices.some((v) => v.ch === ch && v.glideLeft > 0),
    ),
    slurs: seqr.ch.slice(0, CHANNELS).map((c) => c.slurs),
  };
}
