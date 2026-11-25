import type { Sequence } from '../formats/seq';
import type { Program } from '../formats/vab';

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

export type ReverbMode = 'tone' | 'all' | 'off';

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
  | { t: 'load'; seq: Sequence | null; bank: Bank | null }
  | { t: 'play' }
  | { t: 'pause' }
  | { t: 'stop' }
  | { t: 'seek'; sec: number }
  | ({ t: 'opts' } & Options)
  | { t: 'audition'; bank: Bank | null }
  | { t: 'note'; on: boolean; prog: number; note: number; vel: number }
  | { t: 'vag'; data: Uint8Array | null; rate: number };

export const VOICE_STRIDE = 7; // phase, ch, note, level, volL, volR, vag
export const CH_STRIDE = 6; // program, vol, expr, pan, bend, sustain

export interface Snapshot {
  t: 'snap';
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
}
