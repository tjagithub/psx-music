// Metal Gear Solid .sm songs: a count, then for each song a table of 13 track offsets.
import {u32} from "@psx/disc/bytes";
import {DRUMS, type Echo, PAN_LEVEL, SmTrack, SONG_ECHO} from "./mgs-track";
import {NOTE_ON, type Sequence} from "./seq";
import {flatten, type Track} from "./tracks";

const TRACKS = 13;
/** The driver runs on an SPU interrupt every 448 samples; a tempo of 256 would step each time. */
const UPDATE_HZ = 44100 / 448;
/** Ticks per quarter note. The files have no time signature; this only places the bar lines. */
const PPQ = 48;
/** Libspu reverb mode "studio C" and the depth, both set at sound init; every song voice is on. */
const REVERB = {type: 4, depth: 0x4000};

/** The tempo a track sets before its first note. */
export function firstTempo(d: Uint8Array, p: number): number {
  for (; p + 4 <= d.length; p += 4) {
    const note = d[p + 3];
    if (note === 0xd0) return d[p + 2];
    if (note < 0x80 || note === 0xff) break;
  }
  return 255;
}

/** The sequence of tracks that start at these offsets; null when none has a note. */
export function trackSeq(
  d: Uint8Array,
  used: number[],
  echo = SONG_ECHO,
  drums = DRUMS,
): Sequence | null {
  if (used.length === 0) return null;
  return songOf(d, firstTempo(d, used[0]) || 255, (tempo) =>
    used.map((s) => new SmTrack(d, s, tempo, echo, drums)),
  );
}

/** What differs between the drivers of the two games. */
export type SmDriver = Pick<Sequence, "gain" | "panLevel" | "panSides" | "reverb"> & {
  /** Updates per second. */
  driverHz: number;
};
const MGS1: SmDriver = {gain: 0.6, panLevel: PAN_LEVEL, reverb: REVERB, driverHz: UPDATE_HZ};

/** The sequence of the tracks that `make` starts, with the driver's timing and reverb. */
export function songOf(
  d: Uint8Array,
  tempo: number,
  make: (tempo: number) => Track[],
  driver = MGS1,
): Sequence | null {
  const seq = flatten(
    () => make(tempo),
    PPQ,
    Math.round((PPQ * 256 * 1e6) / (driver.driverHz * tempo)),
    d.length,
  );
  if (!seq.events.some((e) => e.kind === NOTE_ON)) return null;
  return {...seq, gain: driver.gain, mono: true, ...driver};
}

function parseSong(d: Uint8Array, table: number, drums: number): Sequence | null {
  if (table + TRACKS * 4 > d.length) return null;
  const starts = Array.from({length: TRACKS}, (_, t) => u32(d, table + t * 4) & 0xffffff);
  if (starts.some((s) => s && (s % 4 || s >= d.length))) return null;
  return trackSeq(d, starts.filter(Boolean), SONG_ECHO, drums);
}

/** Where an effect's track data starts, as the driver's `se_data`. */
const SE_DATA = 0x800;
const SE_SLOTS = 128;

/**
 * The effects of a .se file: a 16-byte header each (priority, track count, kind, character, 3
 * offsets).
 */
export function parseSeEffects(d: Uint8Array, drums = DRUMS): (Sequence | null)[] {
  return Array.from({length: SE_SLOTS}, (_, i) => {
    const h = i * 16;
    const n = Math.min(3, d[h + 1] ?? 0);
    // kind 0 effects set reverb with F6/F7; the others follow a game flag, taken as off
    const echo: Echo = {start: 0, toggle: d[h + 2] === 0};
    const starts = Array.from({length: n}, (_v, t) => SE_DATA + u32(d, h + 4 + t * 4));
    if (starts.some((s) => s % 4 || s + 4 > d.length)) return null;
    return trackSeq(d, starts, echo, drums);
  });
}

/** The songs of a .sm file, in file order; null for a slot without notes. */
export function parseSm(d: Uint8Array, drums = DRUMS): (Sequence | null)[] {
  const n = d.length >= 8 ? u32(d, 0) : 0;
  if (!n || n > 15 || 4 + n * 4 > d.length) return [];
  return Array.from({length: n}, (_, i) => parseSong(d, u32(d, 4 + i * 4) & 0xffff, drums));
}
