// Sunsoft's Hard Edge packs each VH with its SEQ: a u32 size, then LZ data that unpacks to a count (2), two offsets and the files.
import {u32} from "@psx/disc/bytes";
import {unLz16} from "@psx/disc/lz16";
import {parseVh} from "@psx/formats/vab";
import type {Source} from "../sources";

const MAX_PACKED = 1 << 16;
const MAX_SIZE = 1 << 20;
/** The size, the first flag word and the 12-byte table come before the VH's "pBAV". */
const HEAD = 18;
/** A count (2) and the offsets of the pack and its VB, when the VB comes second. */
const OUTER = 12;
/** A VB that comes second is cut here, and the rest starts on the next sector. */
const VB_CUT = 100_000;
const SECTOR = 2048;

export interface PackedPair {
  vh: Uint8Array;
  seq: Uint8Array;
  /** Where the packed data ends in the source. */
  end: number;
  /** Where its VB starts, when that comes after the pack. */
  vbAt?: number;
}

/** The VH and SEQ packed around the "pBAV" at `off`, or null when it is not such a pack. */
export async function readPackedPair(src: Source, off: number): Promise<PackedPair | null> {
  if (off < HEAD) return null;
  const start = off - HEAD + 4;
  const head = await src.read(off - HEAD, HEAD);
  const size = u32(head, 0);
  if (u32(head, 6) !== 2 || u32(head, 10) !== 12 || size < 16 || size > MAX_SIZE) return null;
  const r = unLz16(await src.read(start, MAX_PACKED), size);
  if (!r) return null;
  const at = u32(r.data, 8);
  if (at <= 12 || at >= size) return null;
  const vbAt = await vbAfter(src, off - HEAD - OUTER);
  return {vh: r.data.subarray(12, at), seq: r.data.subarray(at), end: start + r.used, vbAt};
}

export interface BoxedVh {
  vh: Uint8Array;
  vbAt: number;
  /** Where its SEQ starts, when the box has one. */
  seqAt?: number;
}

/** The packed VH around the "pBAV" at `off` in a demo scene's box (count, offsets, VB, VH, SEQ). */
export async function readBoxedVh(src: Source, off: number): Promise<BoxedVh | null> {
  const start = off - 6;
  if (start < SECTOR) return null;
  const size = u32(await src.read(start, 4), 0);
  if (size < 16 || size > MAX_SIZE) return null;
  // one box on the Tokyo Game Show '98 disc lacks the end mark
  const r = unLz16(await src.read(start + 4, MAX_PACKED), size, true);
  const h = r && parseVh(r.data, 0);
  if (!h) return null;
  const last = Math.floor((start - h.bodySize) / SECTOR) * SECTOR;
  for (const box of [last, last - SECTOR]) {
    if (box < 0) break;
    // optilint-disable-next-line await-in-loop -- the second sector is seldom needed
    const d = await src.read(box, 16);
    const n = u32(d, 0);
    if ((n !== 2 && n !== 3) || u32(d, 4) !== 4 * n + 4 || u32(d, 8) !== start - box) continue;
    return {vh: r.data, vbAt: box + u32(d, 4), seqAt: n === 3 ? box + u32(d, 12) : undefined};
  }
  return null;
}

async function vbAfter(src: Source, outer: number): Promise<number | undefined> {
  if (outer < 0) return undefined;
  const d = await src.read(outer, OUTER);
  return u32(d, 0) === 2 && u32(d, 4) === OUTER ? outer + u32(d, 8) : undefined;
}

/** The `size` bytes of a VB that comes after its pack, without the gap at the cut. */
export async function readCutVb(src: Source, at: number, size: number): Promise<Uint8Array> {
  const first = await src.read(at, Math.min(size, VB_CUT));
  if (size <= VB_CUT) return first;
  const out = new Uint8Array(size);
  out.set(first);
  const next = Math.ceil((at + VB_CUT) / SECTOR) * SECTOR;
  out.set(await src.read(next, size - VB_CUT), VB_CUT);
  return out;
}
