import type {SeqEvent, Sequence} from "@psx/formats/seq";
import type {Program, Tone} from "@psx/formats/vab";
import {type Spu, VOICES} from "@psx/spu/spu";
import type {Voice} from "@psx/spu/voice";
import type {Channel} from "./channel";
import type {Bank, RackLfo} from "./types";

/** What a driver may use of the sequencer that runs it. */
export interface Desk {
  readonly spu: Spu;
  readonly ch: Channel[];
  readonly bank: Bank | null;
  /** Starts a voice on one tone; `own` is the voice to use instead of a free one. */
  keyTone(
    c: number,
    t: Tone,
    prog: Program,
    bank: Bank,
    note: number,
    vel: number,
    own?: Voice,
  ): void;
  /** Recomputes a sounding voice, or every one of a channel (-1 = all). */
  apply(v: Voice): void;
  refresh(c?: number): void;
}

/** The channel settings a voice is mixed with. */
export type Mix = Pick<Channel, "vol" | "expr" | "pan">;

/** One value for each hardware voice. */
export const perVoice = <T>(make: () => T): T[] => Array.from({length: VOICES}, make);
export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
/** Pitch register for semitones above a tone's root (0x1000 plays the sample at its own rate). */
export const register = (semis: number): number => Math.round(0x1000 * 2 ** (semis / 12));

/** How a sound driver turns events into voices. This one is libsnd; the others change its rules. */
export class SoundDriver {
  constructor(
    protected readonly desk: Desk,
    protected readonly song: Partial<Sequence> = {},
  ) {}

  /** Forgets everything a song did. */
  reset(): void {}

  /** An event the sequencer doesn't handle itself; these also run while seeking. */
  event?(e: SeqEvent): void;

  /** A controller, before the sequencer's own handling of it. */
  control?(c: number, n: number, val: number): void;

  noteOn(c: number, note: number, vel: number, bank: Bank): void {
    const prog = bank.programs[this.desk.ch[c].program];
    if (!prog) return;
    for (const t of prog.tones)
      if (!(note < t.min || note > t.max)) this.desk.keyTone(c, t, prog, bank, note, vel);
  }

  /** After every note-on event, played or skipped by a seek. */
  noteDone?(c: number): void;

  /** A note-off that the sustain pedal doesn't hold. */
  noteOff?(c: number, note: number): void;

  /** Whether a note-off leaves the voice keyed. */
  holds?(v: Voice): boolean;

  /** The envelope registers for a channel's new note. */
  adsr(_c: number, t: Tone): [adsr1: number, adsr2: number] {
    return [t.adsr1, t.adsr2];
  }

  /** A voice has just been keyed on and has its tone, but no volume or pitch yet. */
  started?(v: Voice, bank: Bank): void;

  mix(v: Voice): Mix {
    return this.desk.ch[v.ch];
  }

  /** Left and right level from the product of all volumes, 0 when muted. */
  levels(
    _v: Voice,
    _t: Tone,
    pan: number,
    _mix: Mix,
    level: number,
  ): [left: number, right: number] {
    const [l, r] = this.sides(pan);
    const g = this.loudness(level);
    return [g * l, g * r];
  }

  /** Libsnd squares the final volume; the driver formats use it as it is. */
  protected loudness(level: number): number {
    return (this.song.linear ? level : level * level) * (this.song.gain ?? 1);
  }

  /** Left and right for the summed pans, from the song's own curve if it has one. */
  protected sides(pan: number): [left: number, right: number] {
    const s = this.song.panSides;
    if (s) return [s[0][Math.round(pan)], s[1][Math.round(pan)]];
    return [pan <= 64 ? 1 : (127 - pan) / 63, pan >= 64 ? 1 : pan / 64];
  }

  /** Semitones above the tone's root, bends included. */
  semis(v: Voice, t: Tone): number {
    const {bend} = this.desk.ch[v.ch];
    const range = bend >= 0 ? t.pbmax : t.pbmin;
    return v.note - t.center + t.shift / 128 + (bend / 8192) * range;
  }

  pitch(v: Voice, t: Tone): number {
    return register(this.semis(v, t));
  }

  /** One driver tick: 60 Hz, or the song's driverHz. */
  tick(): void {}

  /** One tick of the song's own clock. */
  songTick(): void {}

  /** The LFOs running on a channel's sounding voices; songTick is a song tick in driver ticks. */
  lfos?(c: number, voices: Voice[], songTick: number): RackLfo[];

  /** Whether a channel slides in pitch now. */
  sliding?(c: number, voices: Voice[]): boolean;

  /** Notes a channel has taken over by a slur so far. */
  slurs?(c: number): number;
}
