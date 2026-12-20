// Metal Gear Solid .sm songs: a count, then for each song a table of 13 track offsets.
import {u32} from "@psx/disc/bytes";
import {PAN_LEVEL, SmTrack} from "./mgs-track";
import {NOTE_ON, type Sequence} from "./seq";
import {flatten} from "./tracks";

const TRACKS = 13;
/** The driver runs on an SPU interrupt every 448 samples; a tempo of 256 would step each time. */
const UPDATE_HZ = 44100 / 448;
/** Ticks per quarter note. The files have no time signature; this only places the bar lines. */
const PPQ = 48;
/** libspu reverb mode "studio C" and the depth, both set at sound init; every song voice is on. */
const REVERB = {type: 4, depth: 0x4000};

/** The tempo a track sets before its first note. */
function firstTempo(d: Uint8Array, p: number): number {
  for (; p + 4 <= d.length; p += 4) {
    const note = d[p + 3];
    if (note === 0xd0) return d[p + 2];
    if (note < 0x80 || note === 0xff) break;
  }
  return 255;
}

function parseSong(d: Uint8Array, table: number): Sequence | null {
  if (table + TRACKS * 4 > d.length) return null;
  const starts = Array.from({length: TRACKS}, (_, t) => u32(d, table + t * 4) & 0xffffff);
  if (starts.some((s) => s && (s % 4 || s >= d.length))) return null;
  const used = starts.filter(Boolean);
  if (used.length === 0) return null;
  const tempo = firstTempo(d, used[0]) || 255;
  const seq = flatten(
    () => used.map((s) => new SmTrack(d, s, tempo)),
    PPQ,
    Math.round((PPQ * 256 * 1e6) / (UPDATE_HZ * tempo)),
    d.length,
  );
  if (!seq.events.some((e) => e.kind === NOTE_ON)) return null;
  return {...seq, gain: 0.6, mono: true, panLevel: PAN_LEVEL, reverb: REVERB};
}

/** The songs of a .sm file, in file order; null for a slot without notes. */
export function parseSm(d: Uint8Array): (Sequence | null)[] {
  const n = d.length >= 8 ? u32(d, 0) : 0;
  if (!n || n > 15 || 4 + n * 4 > d.length) return [];
  return Array.from({length: n}, (_, i) => parseSong(d, u32(d, 4 + i * 4) & 0xffff));
}
