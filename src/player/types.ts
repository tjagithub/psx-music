import type {Sequence} from "@psx/formats/seq";
import type {Program} from "@psx/formats/vab";

/** A sound bank ready for playback: programs plus the VB sample memory. */
export interface Bank {
  name: string;
  mvol: number;
  programs: (Program | null)[];
  vagOffsets: number[];
  vagSizes: number[];
  vb: Uint8Array;
  /** Driver vibrato waveforms, indexed by Tone.lfo. */
  lfo?: Uint8Array[];
}

export type ReverbMode = "tone" | "all" | "off";

export interface Options {
  loops?: number;
  fadeSec?: number;
  master?: number;
  reverbType?: number;
  reverbDepth?: number;
  reverbMode?: ReverbMode;
  mute?: number;
}

export type Msg =
  | {t: "load"; seq: Sequence | null; bank: Bank | null}
  | {t: "play"}
  | {t: "pause"}
  | {t: "stop"}
  | {t: "seek"; sec: number}
  | ({t: "opts"} & Options)
  | {t: "audition"; bank: Bank | null}
  | {t: "note"; on: boolean; prog: number; note: number; vel: number}
  | {t: "vag"; data: Uint8Array | null; rate: number};

export const VOICE_STRIDE = 7; // phase, ch, note, level, volL, volR, vag
export const CH_STRIDE = 6; // program, vol, expr, pan, bend, sustain

export type LfoKind = "vib" | "trem" | "pan" | "rdm";
export type UnitId = LfoKind | "reverb" | "env" | "slide" | "legato";

/** One channel's running LFO, as the rack draws it. */
export interface RackLfo {
  kind: LfoKind;
  ch: number;
  /** One cycle of the wave, -1..1. */
  wave: Float32Array;
  /** Where in the cycle it is, 0..1. */
  phase: number;
  /** Driver ticks a cycle. */
  period: number;
  /** Peak swing: cents (vib, rdm), percent of the volume (trem) or pan steps (pan). */
  depth: number;
  /** Still in its delay after the note. */
  waiting: boolean;
}

export interface RackEnv {
  adsr1: number;
  adsr2: number;
  channels: number[];
  level: number;
}

export interface RackSnapshot {
  reverb: {preset: number; depth: number; mode: string; channels: number[]};
  lfos: RackLfo[];
  envs: RackEnv[];
  /** Channels sliding in pitch now. */
  slides: number[];
  /** Slurred notes so far, by channel. */
  slurs: number[];
}

/** What a song will use, known before it plays. */
export interface RackPlan {
  units: {id: UnitId; channels: number[]}[];
  envs: {adsr1: number; adsr2: number; channels: number[]}[];
}

export interface Snapshot {
  t: "snap";
  time: number;
  playing: boolean;
  ended: boolean;
  tempo: number;
  gain: number;
  peakL: number;
  peakR: number;
  voices: Float32Array;
  channels: Float32Array;
  scopes: Float32Array;
  rack: RackSnapshot;
}
