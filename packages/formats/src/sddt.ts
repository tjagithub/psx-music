// Silent Hill 2's "SdDt" blocks: the songs and effects that play on the bank before them.
// Layout: docs/konami-sh2.md.
import {u32} from "@psx/disc/bytes";
import {type KdtBuild, parseKdt, PS2_BUILD, PS2_EFFECTS} from "./kdt";
import type {Sequence} from "./seq";
import {SPU2_HZ} from "./sony-hd";

const SDDT = 0x74446453;
const TMID = 0x64696d74;
const TVAG = 0x67617674;
const HEADER = 16;
const SONG = 0x20;

export interface SdDtSong {
  id: number;
  /** Where its KDT1 data starts and ends in the block. */
  from: number;
  to: number;
  seq: Sequence;
}

export interface SdDtBlock {
  songs: SdDtSong[];
  /** The keys the effects play, by program. */
  keys: Map<number, number[]>;
}

/** The size of the block whose first 16 bytes are at o, or 0 if there is none. */
export const sddtSize = (d: Uint8Array, o = 0): number =>
  o + HEADER <= d.length && u32(d, o) === SDDT ? HEADER + u32(d, o + 12) : 0;

/** The song entry at p; its volume (0x12dac in SOUNDCD.IRX) scales the whole song. */
function readSong(d: Uint8Array, p: number, size: number, build: KdtBuild): SdDtSong | null {
  const from = p + SONG;
  const to = Math.min(p + 8 + size, d.length);
  const seq = parseKdt(d, from, to, build);
  const gain = ((seq?.gain ?? 1) * d[p + 16]) / 127;
  return seq && {id: u32(d, p + 8), from, to, seq: {...seq, gain, spuHz: SPU2_HZ}};
}

/** The songs and keys of a block; core is the one that its bank plays on. */
export function parseSdDt(d: Uint8Array, core: 0 | 1 = 0): SdDtBlock {
  const out: SdDtBlock = {songs: [], keys: new Map()};
  const end = Math.min(sddtSize(d), d.length);
  for (let p = HEADER; p + SONG <= end;) {
    const kind = u32(d, p);
    const size = u32(d, p + 4);
    if (kind === TMID) {
      const song = readSong(d, p, size, core ? PS2_EFFECTS : PS2_BUILD);
      if (song) out.songs.push(song);
    } else if (kind === TVAG) {
      const keys = out.keys.get(d[p + 16]) ?? [];
      if (!keys.includes(d[p + 17])) keys.push(d[p + 17]);
      out.keys.set(d[p + 16], keys);
    } else break;
    p += (size + 8 + 15) & ~15;
  }
  return out;
}
