// Konami KCET: KDT1 songs, in SDSQ blocks (Vandal Hearts) or on their own (Silent Hill).
import {u32} from "@psx/disc/bytes";
import {parseKdt, parseSdsq} from "@psx/formats/kdt";
import {CC, type Sequence} from "@psx/formats/seq";
import {buildTimeline} from "@psx/formats/timeline";
import {kdtTitle} from "../titles";
import type {ScanCtx, ScanResult} from "../types";
import type {Source} from "../sources";
import {type Finder, found} from "../finder";

type Scan = (src: Source, off: number, ctx: ScanCtx, out: ScanResult) => Promise<void>;

/** Konami SDSQ block: one or more KDT1 songs, which play on the VABs in "SD0n" containers. */
async function scanSdsq(src: Source, off: number, ctx: ScanCtx, out: ScanResult): Promise<void> {
  // The SDSQ size field wraps at 64 KiB; the KCET chunk size (at +0x14) does not.
  const size = u32(await src.read(off + 0x14, 4), 0);
  const d = await src.read(off, Math.min(size + 0x18, 1 << 21));
  const spans = sdsqSpans.get(out) ?? [];
  spans.push([off, off + d.length]);
  sdsqSpans.set(out, spans);
  const songs = parseSdsq(d, 0);
  const where = ctx.place(off);
  // A block of short entries only holds jingles and sound effects; otherwise entry 1 is the song.
  const sfx = songs.length > 1 && songs.every((s) => buildTimeline(s.seq, 1, 0).duration < 15);
  for (const s of songs) {
    const set = (sfx ? "Sound effects " : "Song ") + s.id;
    const name = sfx ? "SFX " + s.index : s.index === 1 ? set : "Part " + s.index;
    const title = kdtTitle(s.id, size, s.index);
    out.seqs.push({
      ...found(where, {format: "Konami KDT1", family: "kdt"}, ctx.origin, off),
      seq: s.seq,
      part: {set, name},
      title,
    });
  }
}

const TMID = 0x64696d74;
const kdtSeen = new WeakMap<ScanResult, {taken: Set<number>}>();
/** SDSQ blocks already scanned: their KDT1 songs are not bare ones. */
const sdsqSpans = new WeakMap<ScanResult, [number, number][]>();

async function readKdt(src: Source, off: number): Promise<{seq: Sequence; next: number} | null> {
  const size = u32(await src.read(off + 4, 4), 0);
  if (size < 16 || size > 1 << 20) return null;
  const seq = parseKdt(await src.read(off, size + 16), 0);
  return seq && {seq, next: off + ((size + 3) & ~3)};
}

/** A KDT1 song stored on its own (Silent Hill), not inside an SDSQ block. */
async function scanKdt(src: Source, off: number, ctx: ScanCtx, out: ScanResult): Promise<void> {
  if (sdsqSpans.get(out)?.some(([a, b]) => off >= a && off < b)) return;
  const seen = kdtSeen.get(out) ?? {taken: new Set<number>()};
  kdtSeen.set(out, seen);
  if (seen.taken.has(off)) return;
  const where = ctx.place(off);
  // Bare songs are loaded by sector, so they start on one; stray KDT1 copies elsewhere (Vandal Hearts 2) are not songs.
  if (where.inner % 2048) return;
  // Silent Hill 2's songs are entries of a block, which the sh2 finder reads.
  if (off >= 0x20 && u32(await src.read(off - 0x20, 4), 0) === TMID) return;
  const a = await readKdt(src, off);
  if (!a) return;
  // The sector padding after a song holds a stale copy of its start, cut off by whatever follows.
  seen.taken.add(a.next);
  out.seqs.push({
    ...found(where, {format: "Konami KDT1", family: "kdt"}, ctx.origin, off),
    seq: gameVolume(a.seq),
  });
}

/** Most Silent Hill songs set every channel volume to 0 for the game to set; they play at 110. */
export function gameVolume(seq: Sequence): Sequence {
  const vol = seq.events.filter((e) => e.kind === CC && e.a === 7);
  if (vol.length === 0 || vol.some((e) => e.b > 0)) return seq;
  return {
    ...seq,
    events: seq.events.map((e) => (e.kind === CC && e.a === 7 ? {...e, b: 110} : e)),
  };
}

const BY_SIG: Record<string, Scan> = {SDSQ: scanSdsq, KDT1: scanKdt};

export const konami: Finder = {
  name: "konami",
  version: 1,
  sigs: Object.keys(BY_SIG),
  start: (src, ctx, out) => ({
    hit: (off, sig) => BY_SIG[sig](src, off, ctx, out),
  }),
};
