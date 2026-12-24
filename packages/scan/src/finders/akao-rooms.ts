// Parasite Eve: each room in PE.IMG lists its songs with the slot of the sample set the song needs,
// and the game program has the table of where each slot's set starts.
import {u16, u32} from "@psx/disc/bytes";
import {type DiscFile, gamePrograms} from "../finder";
import type {Source} from "../sources";

const SECTOR = 2048;
const ENTRY = 12;
/** A room's song list follows its songs; the farthest on the discs is 0x85BC past a song's end. */
const REACH = 0x10000;

export interface RoomSong {
  id: number;
  offset: number;
  /** Offset in its file; rooms start on a sector there. */
  inner: number;
  size: number;
}

// The table: the shared set's sector (u32), then each slot's start in sectors after it (u16).
// The starts rise; an empty slot starts where the next one does.
/** Slot → index in `sets` (sectors), from the game program. */
export function setSlots(exe: Uint8Array, shared: number, sets: number[]): Map<number, number> {
  for (let o = 0; sets.length > 0 && o + 6 <= exe.length; o += 4) {
    if (u32(exe, o) !== shared || u16(exe, o + 4) !== 0) continue;
    const starts: number[] = [];
    for (let p = o + 4; p + 2 <= exe.length; p += 2) {
      const v = u16(exe, p);
      if (v < (starts.at(-1) ?? 0)) break;
      starts.push(v);
    }
    const slots = sets.map((s) => starts.lastIndexOf(s - shared));
    if (slots.every((s) => s > 0)) return new Map(slots.map((s, k) => [s, k]));
  }
  return new Map();
}

/** The set of a song, from its room's list: u24 size, u24 offset in the room, u16 slot, u16 song. */
export function roomSet(
  after: Uint8Array,
  song: Pick<RoomSong, "inner" | "size">,
  slots: Map<number, number>,
): number | undefined {
  for (let p = 0; p + ENTRY <= after.length; p += 4) {
    if ((u32(after, p) & 0xffffff) !== song.size) continue;
    const at = u32(after, p + 4) & 0xffffff;
    const set = slots.get(u16(after, p + 8));
    if (at && at <= song.inner && (song.inner - at) % SECTOR === 0 && set !== undefined) return set;
  }
  return undefined;
}

/** Song id → index in `sets`, as the game pairs them; empty for a source without the program. */
export async function roomSets(
  src: Source,
  files: DiscFile[],
  shared: number,
  sets: number[],
  songs: RoomSong[],
): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  let slots = new Map<number, number>();
  for (const f of gamePrograms(files)) {
    // optilint-disable-next-line await-in-loop -- stops at the first program that has the table
    slots = setSlots(await src.read(f.offset, f.size), shared, sets);
    if (slots.size > 0) break;
  }
  if (slots.size === 0) return out;
  for (const s of songs) {
    if (out.has(s.id)) continue;
    // optilint-disable-next-line await-in-loop -- one copy of each song is enough
    const set = roomSet(await src.read(s.offset + s.size, REACH), s, slots);
    if (set !== undefined) out.set(s.id, set);
  }
  return out;
}
