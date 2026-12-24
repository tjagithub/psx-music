// State of the AAD sequencer's slots and tracks. See docs/crystal-aad.md.
import {u16} from "@psx/disc/bytes";
import type {AadBank, AadSeq} from "./aad";

/** A delta above this never runs: the sequences park unused commands behind one. */
const NEVER = 1_000_000;

export interface AadTrack {
  start: number;
  pos: number;
  status: number;
  /** Slot tick of the track's last event. */
  last: number;
  /** The next event's delta, read ahead. */
  delta: number;
  loops: {pos: number; count: number}[];
  /** Parameters of the next command that name a variable (bits 0 to 2). */
  indirect: number;
}

export class AadSlot {
  seq: AadSeq | null = null;
  running = false;
  tracks: AadTrack[] = [];
  tempo = 0;
  /** Song position at a moment in microseconds. */
  tick = 0;
  at = 0;
  volume = 127;
  slot = 0;
  ch = 0;
  mute = 0;
  delayed = 0;
  delayedMute = 0;
  delayedUnmute = 0;
  sustain = 0;
  untransposed = 0;
  readonly prog = Array<number>(16).fill(255);
  readonly vol = Array<number>(16).fill(127);
  readonly pan = Array<number>(16).fill(63);
  readonly wheel = Array<number>(16).fill(8192);
  readonly transpose = Array<number>(16).fill(0);

  constructor(readonly index: number) {}

  get usPerTick(): number {
    return this.seq && this.tempo ? this.tempo / this.seq.ppqn : 0;
  }

  tickAt(us: number): number {
    return this.running && this.usPerTick ? this.tick + (us - this.at) / this.usPerTick : this.tick;
  }

  due(t: AadTrack): number {
    if (t.delta > NEVER) return Infinity;
    return this.at + (t.last + t.delta - this.tick) * this.usPerTick;
  }

  /** When the first of the tracks is due. */
  nextDue(): number {
    let tick = Infinity;
    for (const t of this.tracks) if (t.delta <= NEVER) tick = Math.min(tick, t.last + t.delta);
    return tick === Infinity ? tick : this.at + (tick - this.tick) * this.usPerTick;
  }
}

/** What the sequence commands can do to the sequencer. */
export interface AadDriver {
  readonly bank: AadBank;
  readonly slots: AadSlot[];
  getVar(n: number): number;
  setVar(n: number, v: number): void;
  assign(s: AadSlot, seq: number): void;
  start(s: AadSlot): void;
  stop(s: AadSlot): void;
  pause(s: AadSlot): void;
  resume(s: AadSlot): void;
  setTempo(s: AadSlot, quarter: number): void;
  muteChannels(s: AadSlot, mask: number): void;
  unmuteChannels(s: AadSlot, mask: number): void;
  /** The channel's volume and pan reach its notes that sound. */
  refresh(s: AadSlot, ch: number): void;
}

/** Labels count from the start of the track that jumps. */
export const labelAt = (b: AadBank, t: AadTrack, n: number): number => t.start + (b.labels[n] ?? 0);
export const mask16 = (p: Uint8Array): number => u16(p, 0);
