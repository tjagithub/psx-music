export const CHANNELS = 32;
/** The channel that plays the notes the user tries, beside the song's own. */
export const AUDITION = CHANNELS;
/** The controllers the sequencer or its driver acts on. */
export const HANDLED_CC = new Set([1, 2, 7, 10, 11, 64, 91, 120, 121, 123]);

/** What every driver keeps per channel; a driver holds the rest of its state itself. */
export interface Channel {
  program: number;
  vol: number;
  expr: number;
  pan: number;
  bend: number;
  sustain: boolean;
  /** Driver reverb switch; null = use the tone's flag. */
  rev: boolean | null;
}

export const freshChannel = (): Channel => ({
  program: 0,
  vol: 127,
  expr: 127,
  pan: 64,
  bend: 0,
  sustain: false,
  rev: null,
});

/** One value for each channel, the audition one included. */
export const perChannel = <T>(make: () => T): T[] => Array.from({length: CHANNELS + 1}, make);
