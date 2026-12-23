import {FFT_WAVE} from "@psx/formats/fft-mod";
import {
  LFO_DELAY,
  LFO_DEPTH,
  LFO_OFF,
  LFO_ON,
  LFO_RAMP,
  LFO_RATE,
  LFO_SLIDE,
} from "@psx/formats/seq";
import {tickWave} from "./fft-lfo";
import {KONAMI, RANDOM, rdmWave, vibWave} from "./konami-lfo";

// Square AKAO driver LFOs (vibrato, tremolo, auto-pan), from our analysis of the FF7 and Parasite Eve drivers.
// The wave steps every `rate` driver ticks; the delay and depth slides count song ticks.

interface Wave {
  pts: Int16Array | Int32Array;
  /** Konami and FFT ("tick") waves add semitones instead of scaling the pitch register. */
  fine?: "vib" | "rdm" | "tick";
  /** Index the wave loops back to: past the fade-in cycles. */
  loop: number;
}

/** A cycle, optionally led by three cycles at 1/4, 2/4 and 3/4 of its height. */
function wave(cycle: number[], fade: boolean): Wave {
  const pre = fade ? [1, 2, 3].flatMap((c) => cycle.map((v) => Math.trunc((v * c) / 4))) : [];
  return {pts: Int16Array.from([...pre, ...cycle]), loop: pre.length};
}

const sine = (n: number): number[] =>
  Array.from({length: n}, (_, k) => Math.round(32767 * Math.sin((2 * Math.PI * k) / n)));
const SQUARE = [32767, -32767];
const UP = [32767, 0];
const DOWN = [-32767, 0];
const TRI = Array.from({length: 16}, (_, k) =>
  Math.trunc((32767 * (k <= 4 ? k : k <= 12 ? 8 - k : k - 16)) / 4),
);
// The driver's long sine skips the fourth of its 40 points.
const SINE39 = sine(40).filter((_, k) => k !== 3);
const SINE20 = sine(20);
let seed = 1;
const NOISE = Array.from(
  {length: 256},
  () => ((seed = (seed * 1103515245 + 12345) >>> 0) >>> 16) - 32768,
);

/** The driver's 16 wave types; 12 is a noise table, here our own. */
export const WAVES: Wave[] = [
  wave(SQUARE, true),
  wave(SQUARE, false),
  wave(UP, true),
  wave(UP, false),
  wave(DOWN, true),
  wave(DOWN, false),
  wave(SINE39, true),
  wave(SINE39, false),
  wave(TRI, true),
  wave(TRI, false),
  wave(SINE20, true),
  wave(SINE20, false),
  wave(NOISE, false),
  wave(TRI, false),
  wave(TRI, true),
  wave(TRI, false),
];

/** One channel LFO: its settings and where it is. */
export interface Lfo {
  on: boolean;
  wave: Wave;
  rate: number;
  delay: number;
  /** Raw driver depth: vibrato byte << 8 (bit 15 = wide), tremolo byte << 8, pan byte << 7. */
  depth: number;
  slideLeft: number;
  slideStep: number;
  /** Song ticks until the wave starts. */
  wait: number;
  /** Driver ticks until the next step. */
  count: number;
  pos: number;
  /** Wave value of the current step. */
  value: number;
  /** FFT fade-in: height of the next step in 1/256, and what each step adds. */
  ramp: number;
  rampStep: number;
}

export const freshLfo = (): Lfo => ({
  on: false,
  wave: WAVES[1],
  rate: 1,
  delay: 0,
  depth: 0,
  slideLeft: 0,
  slideStep: 0,
  wait: 0,
  count: 1,
  pos: 0,
  value: 0,
  ramp: 256,
  rampStep: 256,
});

const BUILT_WAVES = new Map<number, Wave>();

/** A driver wave by number; Konami and FFT waves are built from their settings. */
function waveFor(b: number): Wave {
  if (b < KONAMI) return WAVES[b] ?? WAVES[1];
  let w = BUILT_WAVES.get(b);
  if (!w) {
    if (b >= FFT_WAVE) w = tickWave(b);
    else w = b >= RANDOM ? rdmWave(b & 0xff, (b >> 8) & 0xffff) : vibWave(b & 0xff);
    BUILT_WAVES.set(b, w);
  }
  return w;
}

export function lfoEvent(l: Lfo, field: number, b: number): void {
  switch (field) {
    case LFO_OFF:
      l.on = false;
      l.value = 0;
      return;
    case LFO_ON:
      l.on = true;
      l.wave = waveFor(b);
      if (l.wave.fine) l.slideLeft = 0;
      restartLfo(l);
      return;
    case LFO_RATE:
      l.rate = b;
      return;
    case LFO_DELAY:
      l.delay = b;
      return;
    case LFO_DEPTH:
      l.depth = b;
      return;
    case LFO_RAMP:
      l.ramp = l.rampStep = b;
      return;
    case LFO_SLIDE:
      l.slideLeft = b >>> 16;
      l.slideStep = Math.trunc(((b & 0xffff) - l.depth) / l.slideLeft);
      return;
  }
}

/** Every note restarts the channel's LFOs, slurred ones too. */
export function restartLfo(l: Lfo): void {
  l.wait = l.delay;
  l.count = 1;
  l.pos = 0;
  if (l.wave.fine !== "tick") return;
  l.ramp = l.rampStep;
  l.value = 0;
}

const peek = (l: Lfo): number => l.wave.pts[l.pos < l.wave.pts.length ? l.pos : l.wave.loop];

/** One driver tick; true when the output changed. */
export function lfoTick(l: Lfo): boolean {
  if (!l.on || l.wave.fine === "tick" || l.wait > 0 || --l.count > 0) return false;
  l.count = l.rate;
  if (l.pos >= l.wave.pts.length) l.pos = l.wave.loop;
  const v = l.wave.pts[l.pos++];
  if (v === l.value) return false;
  l.value = v;
  return true;
}

/** One song tick of an FFT LFO: its delay, then its wave, faded in; true when the output changed. */
function tickStep(l: Lfo): boolean {
  if (!l.on) return false;
  if (l.wait > 0) {
    l.wait--;
    return false;
  }
  let v = l.wave.pts[l.pos++];
  if (l.pos >= l.wave.pts.length) l.pos = l.wave.loop;
  if (l.ramp < 256) {
    v = (v >> 8) * l.ramp;
    l.ramp += l.rampStep;
  }
  if (v === l.value) return false;
  l.value = v;
  return true;
}

/** One song tick: the delay counts down and the depth slides; true when the output changed. */
export function lfoSongTick(l: Lfo): boolean {
  if (l.wave.fine === "tick") return tickStep(l);
  if (l.wait > 0) l.wait--;
  if (!l.slideLeft) return false;
  l.slideLeft--;
  l.depth = (l.depth + l.slideStep) & 0xffff;
  // The driver rescales at once, from the value the next step will read.
  if (l.on && !l.wait && l.count !== 1) l.value = peek(l);
  return l.on;
}

/** Vibrato on a pitch register value: the swing scales with the pitch, and rises count double. */
export function vibrato(l: Lfo, pitch: number): number {
  if (!l.on || !l.value || l.wave.fine) return pitch;
  const d = (l.depth & 0x7f00) >> 8;
  const amp = Math.floor((d * (l.depth & 0x8000 ? pitch : Math.floor((pitch * 15) / 256))) / 128);
  const out = Math.floor((amp * l.value) / 65536);
  return pitch + (out < 0 ? out : 2 * out);
}

/** Tremolo as a volume factor. */
export const tremolo = (l: Lfo): number =>
  l.on && l.value && !l.wave.fine ? Math.max(0, 1 + ((l.depth >> 8) * l.value) / 4194304) : 1;

/** What an FFT volume LFO adds to a CC 7 volume. */
export const volumeSwing = (l: Lfo): number =>
  l.on && l.wave.fine === "tick" ? (l.value >> 16) / 256 : 0;

/** Auto-pan offset in pan steps (0..127 scale). */
export const panSwing = (l: Lfo): number =>
  l.on && l.value ? ((l.depth >> 8) * l.value) >> 15 : 0;
