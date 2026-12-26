// EXST streams (Hungry Ghosts, PS2): headers, and the game's stream table. Layout: docs/sony-exst.md.
import {u16, u32} from "@psx/disc/bytes";

const EXST = 0x54535845;
export const HEADER = 120;
/** Streams start on, and channels take turns within, a DVD sector. */
export const SECTOR = 2048;
const ROW = 20;
const ONE = 0x3f800000;
/** The volume register's value that most streams use for both sides. */
const FULL = 0x1fff;
const MIX = 0x18;
const SIDE = 32;

export interface ExstHeader {
  channels: number;
  rate: number;
  /** First sector of the loop; undefined when it plays once. */
  loop?: number;
  /** Length in sectors as the header counts it. */
  sectors: number;
  /** Each channel's level on the left, then on the right; 1 is the usual level. */
  mix: [number[], number[]];
}

/** The header at p; null if there isn't one. */
export function exstHeader(d: Uint8Array, p: number): ExstHeader | null {
  if (p + HEADER > d.length || u32(d, p) !== EXST) return null;
  const channels = u16(d, p + 6);
  const rate = u32(d, p + 8);
  if (![1, 2, 4].includes(channels) || rate < 4000 || rate > 48000) return null;
  const side = (s: number) =>
    Array.from({length: channels}, (_, c) => u32(d, p + MIX + s * SIDE + c * 4) / FULL);
  return {
    channels,
    rate,
    loop: u32(d, p + 12) ? u32(d, p + 16) : undefined,
    sectors: u32(d, p + 20),
    mix: [side(0), side(1)],
  };
}

/** A block of headers, by stream number: 0 is left blank. Null if d is something else. */
export function exstHeaders(d: Uint8Array): (ExstHeader | null)[] | null {
  if (d.length % HEADER || u32(d, HEADER) !== EXST) return null;
  return Array.from({length: d.length / HEADER}, (_, i) => exstHeader(d, i * HEADER));
}

export interface StreamRow {
  /** Sector of the stream file, and its length in sectors. */
  from: number;
  sectors: number;
  /** 0 is voice and scenes, 1 music and ambience, 2 four-channel ambience. */
  type: number;
}

/** The row at p: [sector][byte][size][volume f32][type u8]; null if it isn't one. */
function rowAt(d: Uint8Array, p: number): StreamRow | null {
  if (p + ROW > d.length) return null;
  const from = u32(d, p);
  const size = u32(d, p + 8);
  const type = d[p + 16];
  if (u32(d, p + 4) !== from * SECTOR || !size || size % SECTOR || type > 2) return null;
  return {from, sectors: size / SECTOR, type};
}

/** The game's table by stream number: a blank row 0, then streams in file order. */
export function streamTable(exe: Uint8Array, count: number): (StreamRow | null)[] | null {
  for (let p = ROW; p + ROW * (count - 1) <= exe.length; p += 4) {
    if (u32(exe, p + 12) !== ONE || u32(exe, p) !== 0 || !rowAt(exe, p)) continue;
    const rows = Array.from({length: count - 1}, (_, i) => rowAt(exe, p + i * ROW));
    const follows = (r: StreamRow | null, i: number) =>
      r && (!i || r.from >= rows[i - 1]!.from + rows[i - 1]!.sectors);
    if (rows.every(follows)) return [null, ...rows];
  }
  return null;
}
