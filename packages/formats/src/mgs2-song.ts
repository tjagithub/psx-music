// Metal Gear Solid 2 songs: MGS1's .sm events on up to 32 tracks, with a level per track for each
// of the game's patterns (docs/konami-mgs2.md).
import {u32} from "@psx/disc/bytes";
import {firstTempo, type SmDriver, songOf} from "./mgs-song";
import {PAN_AT} from "./mgs-track";
import {type Cuts, MGS2_HZ, Sm2Track} from "./mgs2-track";
import {CC, type Sequence} from "./seq";
import type {Track, TrackOut} from "./tracks";

/** The patterns of songs 0 to 3, as the code of The Document of Metal Gear Solid 2 names them. */
export const MGS2_PATTERNS = ["Detect", "Alert", "Evasion", "Caution"];
const MAX_SONGS = 64;
const MAX_TRACKS = 32;
/** Level a track starts at in this song: [x, fade, level, F8]. */
const LEVEL = 0xf8;
const EXPRESSION = 11;
/** Right level of 0x3fff for each driver pan (0x1ab84); the left one reads it from the end. */
const PAN = [
  0x0, 0x141, 0x352, 0x6f5, 0xa7a, 0xde3, 0xf5d, 0x12f7, 0x1617, 0x1919, 0x1a66, 0x1d40, 0x1ffc,
  0x229c, 0x2404, 0x2677, 0x28ce, 0x2b07, 0x2d24, 0x2e44, 0x2fff, 0x31a3, 0x329d, 0x344b, 0x35db,
  0x374f, 0x3811, 0x3958, 0x3a82, 0x3b90, 0x3c81, 0x3ce3, 0x3daa, 0x3e55, 0x3ef1, 0x3f25, 0x3f87,
  0x3fcb, 0x3ff3, 0x3fff, 0x3fff,
];
const side = (at: (pan: number) => number) => PAN_AT.map((p) => PAN[at(p)] / 0x3fff);
/** Libsd's hall at an effect volume of 0x2000 (0xf904). The gain is headroom, not the driver's. */
const DRIVER: SmDriver = {
  gain: 0.6,
  panSides: [side((p) => 40 - p), side((p) => p)],
  reverb: {type: 5, depth: 0x2000},
  driverHz: MGS2_HZ,
};

/** A song's track that keeps its place in the song as its channel, at the level the song sets. */
class PatternTrack implements Track {
  loopTick = 0;
  private started = false;

  constructor(
    private readonly t: Sm2Track,
    readonly ch: number,
    private readonly level: number,
  ) {}

  get tick(): number {
    return this.t.tick;
  }
  get jumped(): boolean {
    this.loopTick = this.t.loopTick;
    return this.t.jumped;
  }
  get done(): boolean {
    return this.t.done;
  }

  step(out: TrackOut): void {
    if (!this.started) out.emit(CC, EXPRESSION, this.level >> 1);
    this.started = true;
    this.t.step(out);
  }

  release(out: TrackOut): void {
    this.t.release(out);
  }
}

/** The F8 level before a track's first note; full when it has none. */
function startLevel(d: Uint8Array, p: number): number {
  for (; p + 4 <= d.length; p += 4) {
    const op = d[p + 3];
    if (op === LEVEL) return d[p + 2];
    if (op < 0x80 || op === 0xf2 || op === 0xf3 || op === 0xff) break;
  }
  return 255;
}

/** Offset past the FF that ends a track. */
function trackEnd(d: Uint8Array, p: number): number {
  while (p + 4 <= d.length && d[p + 3] !== 0xff) p += 4;
  return p + 4;
}

export interface Mgs2Songs {
  /** In file order; null for a slot without notes. */
  songs: (Sequence | null)[];
  /** Bytes up to the end of the last track. */
  size: number;
}

/** Where each track of the song at `table` starts, in order; null if one is out of the data. */
function trackStarts(d: Uint8Array, table: number): number[] | null {
  if (table + 4 > d.length) return null;
  const n = (u32(d, table) - table) / 4;
  if (!Number.isInteger(n) || n < 1 || n > MAX_TRACKS) return null;
  const starts = Array.from({length: n}, (_, t) => u32(d, table + t * 4));
  return starts.every((s) => s % 4 === 0 && s + 4 <= d.length) ? starts : null;
}

/** Tracks silent in this song only rest, in loops of another length, so they are left out. */
function song(d: Uint8Array, starts: number[]): Sequence | null {
  const used = starts.flatMap((at, ch) => {
    const level = startLevel(d, at);
    return level > 0 && d[at + 3] !== 0xff && starts.indexOf(at) === ch ? [{at, ch, level}] : [];
  });
  if (used.length === 0) return null;
  const cuts: Cuts = {};
  const tracks = (tempo: number) =>
    used.map(({at, ch, level}) => new PatternTrack(new Sm2Track(d, at, tempo, cuts), ch, level));
  const seq = songOf(d, firstTempo(d, used[0].at) || 255, tracks, DRIVER);
  return seq && Object.keys(cuts).length > 0 ? {...seq, instruments: cuts} : seq;
}

/** The songs of a song block, which may have other data after it; null if it is no such block. */
export function parseMgs2Songs(d: Uint8Array): Mgs2Songs | null {
  const n = d.length >= 8 ? u32(d, 0) : 0;
  if (!n || n > MAX_SONGS || 4 + n * 4 > d.length) return null;
  const all = Array.from({length: n}, (_, i) => trackStarts(d, u32(d, 4 + i * 4)));
  if (!all.every((s) => s !== null)) return null;
  return {
    songs: all.map((s) => song(d, s)),
    size: all.flat().reduce((end, s) => Math.max(end, trackEnd(d, s)), 0),
  };
}
