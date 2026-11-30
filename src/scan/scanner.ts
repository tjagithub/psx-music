import {hex, u16, u32} from "../formats/bytes";
import {finishAkao, scanAkao} from "./akao-scan";
import {scanPackedAkao} from "./akao-packed";
import {parseSmds, parseWds} from "../formats/fft";
import {parseKdt, parseSdsq} from "../formats/kdt";
import {parseMpk, parseMpkMidi} from "../formats/mpk";
import {parseSShd, parseSSsq} from "../formats/sss";
import {CC, END, parseSeq, type Sequence} from "../formats/seq";
import {parseVagHeader} from "../formats/vag";
import {type Program, parseVh, vbFit, vhSize} from "../formats/vab";
import {buildTimeline} from "../player/timeline";
import type {Source} from "./sources";
import {kdtTitle} from "./titles";
import {endFit, VbIndex} from "./vb-search";

export interface Found {
  /** Where it was found: "path@0x…" (shown as a tooltip; the library builds display labels). */
  name: string;
  origin: string;
  offset: number;
  /** Container file inside the origin (ISO path, PSF or loose file name); '' when unknown. */
  file: string;
  inner: number;
  format: string;
  /** Songs only pair with banks of the same family (sony, fft…). */
  family: string;
  /** Name of the archive entry it sits in, when the container has a name table. */
  entry?: string;
}
export interface FoundBank extends Found {
  programs: (Program | null)[];
  vagOffsets: number[];
  vagSizes: number[];
  mvol: number;
  vb: Uint8Array;
  vbFrom: string;
  /** How well the sample table matches the VB data (1 = every sample ends on an end flag). */
  fit: number;
  /** Driver bank number that sequences refer to. */
  tag?: number;
  lfo?: Uint8Array[];
}
export interface FoundSeq extends Found {
  seq: Sequence;
  title?: string;
  tag?: number;
  /**
   * One of several songs in a set: the set's heading ("Song 16", "Sound effects 37") and this
   * entry's name.
   */
  part?: {set: string; name: string};
}
export interface FoundVag extends Found {
  rate: number;
  data: Uint8Array;
}
export interface ScanResult {
  banks: FoundBank[];
  seqs: FoundSeq[];
  vags: FoundVag[];
}

export interface Place {
  name: string;
  file: string;
  inner: number;
  /** Set when the hit is at the start of a file whose size is given. */
  fileSize?: number;
  key?: string;
  entry?: string;
}

export interface ScanCtx {
  origin: string;
  place(offset: number): Place;
  /** Finds a separately stored VB body for a header-only VH file. */
  findVb?(place: Place, bodySize: number): Promise<{data: Uint8Array; name: string} | null>;
  /** Other files in the same directory, as offsets into the source. */
  siblings?(place: Place): {path: string; offset: number; size: number}[];
  /** Every file of a disc, as offsets into the source. */
  files?(): {path: string; offset: number; size: number}[];
  onProgress?(frac: number): void;
}

const CHUNK = 8 << 20;
const MAX_HITS = 20000;
const SIGS: [string, number][] = [
  ["pQES", 0],
  ["pBAV", 1],
  ["VAGp", 2],
  ["smds", 3],
  ["dwds", 4],
  ["wds ", 4],
  ["SShd", 5],
  ["SSsq", 6],
  ["hMPK", 7],
  ["SDSQ", 8],
  ["KDT1", 9],
  ["AKAO", 10],
];
const SIG_KIND = new Map(
  SIGS.map(([s, k]) => [
    (s.charCodeAt(0) | (s.charCodeAt(1) << 8) | (s.charCodeAt(2) << 16) | (s.charCodeAt(3) << 24))
      >>> 0,
    k,
  ]),
);
const FIRST = new Uint8Array(256);
for (const [s] of SIGS) FIRST[s.charCodeAt(0)] = 1;

export async function findHits(
  src: Source,
  onProgress?: (f: number) => void,
): Promise<[number, number][]> {
  const hits: [number, number][] = [];
  for (let pos = 0; pos < src.size && hits.length < MAX_HITS; pos += CHUNK) {
    // optilint-disable-next-line await-in-loop -- chunks are read in order to bound memory
    const d = await src.read(pos, CHUNK + 3);
    const lim = Math.min(CHUNK, d.length - 3);
    for (let i = 0; i < lim; i++) {
      if (!FIRST[d[i]]) continue;
      const k = SIG_KIND.get(u32(d, i));
      if (k !== undefined) hits.push([pos + i, k]);
    }
    onProgress?.(Math.min(1, (pos + CHUNK) / src.size) * 0.85);
  }
  return hits;
}

const at = (p: Place, extra: Partial<Found>, origin: string, offset: number) => ({
  name: p.name,
  origin,
  offset,
  file: p.file,
  inner: p.inner,
  entry: p.entry,
  format: "",
  family: "sony",
  ...extra,
});

async function scanSeq(src: Source, off: number, ctx: ScanCtx, out: ScanResult): Promise<void> {
  let d = await src.read(off, 1 << 16);
  let seqs = parseSeq(d, 0, true);
  if (!seqs.length || seqs[seqs.length - 1].events.at(-1)?.kind !== END) {
    if (d.length === 1 << 16) d = await src.read(off, 1 << 20);
    const again = parseSeq(d, 0, false);
    if (again.length >= seqs.length) seqs = again;
  }
  const where = ctx.place(off);
  const format = u32(d, 4) === 0x01000000 ? "SEQ" : "SEP";
  for (const seq of seqs) out.seqs.push({...at(where, {format}, ctx.origin, off), seq});
}

async function scanBank(src: Source, off: number, ctx: ScanCtx, out: ScanResult): Promise<void> {
  const ps = u16(await src.read(off, 32), 18);
  if (ps < 1 || ps > 128) return;
  const size = vhSize(ps);
  const h = parseVh(await src.read(off, size), 0);
  if (!h) return;
  const where = ctx.place(off);
  // Konami KCET games wrap each VAB in an "SD0n" container; its songs are KDT1, not SEQ.
  const sd = off >= 0x20 ? await src.read(off - 0x20, 0x20) : null;
  const kdt = sd !== null && sd[0] === 0x53 && sd[1] === 0x44 && sd[2] === 0x30;
  let vb: Uint8Array | null = null;
  let vbFrom = "inline";
  if (where.fileSize !== undefined && where.fileSize <= size + 64 && ctx.findVb) {
    const r = await ctx.findVb(where, h.bodySize);
    if (r) {
      vb = r.data;
      vbFrom = r.name;
    }
  }
  let fit = vb ? vbFit(vb, 0, h) : 0;
  if (!vb) {
    [vb, fit] = await locateVb(src, off + size, h);
    if (endFit(vb, 0, h) < 0.5) {
      const idx = await fileIndex(src, ctx, where);
      const hit = idx?.find(h, off + size);
      if (idx && hit) {
        vb = await src.read(hit.at, h.bodySize);
        fit = vbFit(vb, 0, h);
        vbFrom = (where.file || ctx.origin) + "@" + hex(hit.at - idx.start);
      }
    }
  }
  const body = new Uint8Array(h.bodySize);
  body.set(vb.subarray(0, h.bodySize));
  out.banks.push({
    ...at(where, {format: "VAB v" + h.version, family: kdt ? "kdt" : "sony"}, ctx.origin, off),
    programs: h.programs,
    vagOffsets: h.vagOffsets,
    vagSizes: h.vagSizes,
    mvol: h.mvol || 127,
    vb: body,
    vbFrom,
    fit,
  });
}

const indexes = new WeakMap<Source, Map<number, Promise<VbIndex | null>>>();

/**
 * End-block index of the file holding `where`, built once per scan (the whole source when not on a
 * disc).
 */
function fileIndex(src: Source, ctx: ScanCtx, where: Place): Promise<VbIndex | null> {
  const self = ctx.siblings?.(where).find((x) => x.path === where.file);
  if (ctx.siblings && !self) return Promise.resolve(null);
  const [start, size] = self ? [self.offset, self.size] : [0, src.size];
  let m = indexes.get(src);
  if (!m) indexes.set(src, (m = new Map()));
  let p = m.get(start);
  if (!p) m.set(start, (p = VbIndex.build(src, start, size)));
  return p;
}

const SLACK = 0x2000;

// Archives often pad the VH to a sector boundary, so the VB need not follow it directly.
// Candidate starts are tried in 16-byte steps and judged by where the sample end flags fall.
async function locateVb(
  src: Source,
  start: number,
  h: {bodySize: number; vagOffsets: number[]; vagSizes: number[]},
): Promise<[Uint8Array, number]> {
  const d = await src.read(start, h.bodySize + SLACK);
  let best = 0;
  let bestFit = vbFit(d, 0, h);
  for (let k = 16; k <= SLACK && bestFit < 1; k += 16) {
    const f = vbFit(d, k, h);
    if (f > bestFit + 0.05) {
      best = k;
      bestFit = f;
    }
  }
  return [d.subarray(best, best + h.bodySize), bestFit];
}

async function scanVag(src: Source, off: number, ctx: ScanCtx, out: ScanResult): Promise<void> {
  const h = parseVagHeader(await src.read(off, 48), 0);
  if (!h) return;
  // optilint-disable-next-line typed-array-subarray -- own buffer, so it can be transferred
  const data = (await src.read(off + 48, h.dataSize)).slice();
  const where = ctx.place(off);
  const name = h.name ? where.name + " (" + h.name + ")" : where.name;
  out.vags.push({...at(where, {name, format: "VAG"}, ctx.origin, off), rate: h.rate, data});
}

async function scanSmds(src: Source, off: number, ctx: ScanCtx, out: ScanResult): Promise<void> {
  const r = parseSmds(await src.read(off, 1 << 16), 0);
  if (!r) return;
  const extra = {format: "FFT smds", family: "fft"};
  const title = /^music_?\d+(\.mid)?$/i.test(r.title ?? "") ? undefined : r.title;
  out.seqs.push({...at(ctx.place(off), extra, ctx.origin, off), seq: r.seq, title, tag: r.wdsId});
}

async function scanWds(src: Source, off: number, ctx: ScanCtx, out: ScanResult): Promise<void> {
  const head = await src.read(off, 0x30);
  const hdr = u32(head, 0x10);
  if (hdr > 0x4000) return;
  const b = parseWds(await src.read(off, hdr + 16), 0);
  if (!b) return;
  // optilint-disable-next-line typed-array-subarray -- own buffer, so it can be transferred
  const vb = (await src.read(off + b.headerSize, b.bodySize)).slice();
  out.banks.push({
    ...at(ctx.place(off), {format: b.format, family: "fft"}, ctx.origin, off),
    programs: b.programs,
    vagOffsets: b.vagOffsets,
    vagSizes: b.vagSizes,
    mvol: 127,
    vb,
    vbFrom: "inline",
    fit: vbFit(vb, 0, b),
    tag: b.tag,
  });
}

interface SsDir {
  start: number;
  blocks: {off: number; size: number}[];
}

// SS archive entries start on a sector with a directory: n block sizes, then n offsets (the first is 8n).
async function findSsDir(src: Source, block: number): Promise<SsDir | null> {
  for (let m = block - (block % 2048); m >= 0 && m > block - 0x40000; m -= 2048) {
    const d = await src.read(m, 136);
    for (let n = 1; n <= 16; n++) {
      if (u32(d, 4 * n) !== 8 * n) continue;
      const blocks = Array.from({length: n}, (_, i) => ({
        off: m + u32(d, 4 * (n + i)),
        size: u32(d, 4 * i),
      }));
      if (blocks.some((b) => b.off === block)) return {start: m, blocks};
    }
  }
  return null;
}

// Minigames keep the sample bodies in a sibling file that starts with a u32 offset table (first entry 4n).
async function siblingBody(
  src: Source,
  ctx: ScanCtx,
  where: Place,
  size: number,
): Promise<number | null> {
  for (const f of ctx.siblings?.(where) ?? []) {
    if (f.path === where.file || f.size < size) continue;
    // optilint-disable-next-line await-in-loop -- stops at the first match
    const d = await src.read(f.offset, 72);
    const n = u32(d, 0) / 4;
    if (!Number.isInteger(n) || n < 2 || n > 17) continue;
    for (let i = 0; i + 1 < n; i++)
      if (u32(d, 4 * i + 4) - u32(d, 4 * i) === size) return f.offset + u32(d, 4 * i);
  }
  return null;
}

async function scanSsBank(src: Source, off: number, ctx: ScanCtx, out: ScanResult): Promise<void> {
  const start = off - 12;
  const head = await src.read(start, 8);
  const b = parseSShd(await src.read(start, u32(head, 0)), 0);
  if (!b) return;
  const where = ctx.place(start);
  const dir = await findSsDir(src, start);
  const body =
    dir?.blocks.find((x) => x.size === b.bodySize && x.off !== start)?.off
    ?? (await siblingBody(src, ctx, where, b.bodySize));
  if (body === null) return;
  // optilint-disable-next-line typed-array-subarray -- own buffer, so it can be transferred
  const vb = (await src.read(body, b.bodySize)).slice();
  out.banks.push({
    ...at(where, {format: b.format, family: "sss"}, ctx.origin, start),
    programs: b.programs,
    vagOffsets: b.vagOffsets,
    vagSizes: b.vagSizes,
    mvol: 127,
    vb,
    vbFrom: "inline",
    fit: vbFit(vb, 0, b),
    tag: dir?.start,
    lfo: b.lfo,
  });
}

const seqHash = new WeakMap<FoundSeq, number>();

function fnv(d: Uint8Array): number {
  let h = 0x811c9dc5;
  for (const x of d) h = Math.imul(h ^ x, 0x1000193);
  return h >>> 0;
}

// Levels embed copies of their song outside any directory; a copy takes the bank of its original.
function tagCopies(seqs: FoundSeq[]): void {
  const byHash = new Map<number, number>();
  for (const s of seqs)
    if (s.tag !== undefined && seqHash.has(s)) byHash.set(seqHash.get(s) ?? 0, s.tag);
  for (const s of seqs)
    if (s.tag === undefined && seqHash.has(s)) s.tag = byHash.get(seqHash.get(s) ?? 0);
}

async function scanSsSeq(src: Source, off: number, ctx: ScanCtx, out: ScanResult): Promise<void> {
  const start = off - 12;
  const dir = await findSsDir(src, start);
  const size = dir?.blocks.find((b) => b.off === start)?.size ?? 1 << 18;
  const d = await src.read(start, size);
  const seq = parseSSsq(d, 0);
  if (!seq) return;
  const found: FoundSeq = {
    ...at(ctx.place(start), {format: "Sony SSsq", family: "sss"}, ctx.origin, start),
    seq,
    tag: dir?.start,
  };
  seqHash.set(found, fnv(d.subarray(16, seq.byteLength)));
  out.seqs.push(found);
}

/** Tone-table hash of each hMPK bank, and whether its own body holds every sample it plays. */
const mpkInfo = new WeakMap<FoundBank, {sig: number; whole: boolean}>();

async function scanMpk(src: Source, off: number, ctx: ScanCtx, out: ScanResult): Promise<void> {
  const head = await src.read(off, 0x800);
  const m = parseMpk(head, 0);
  if (!m) return;
  const seq = parseMpkMidi(await src.read(off + m.midiOff, m.midiSize), 0);
  // optilint-disable-next-line typed-array-subarray -- own buffer, so it can be transferred
  const vb = (await src.read(off + m.bodyOff, m.bank.bodySize)).slice();
  const where = ctx.place(off);
  const bank: FoundBank = {
    ...at(where, {format: m.bank.format, family: "mpk"}, ctx.origin, off),
    programs: m.bank.programs,
    vagOffsets: m.bank.vagOffsets,
    vagSizes: m.bank.vagSizes,
    mvol: 127,
    vb,
    vbFrom: "inline",
    fit: vbFit(vb, 0, m.bank),
    tag: off,
  };
  mpkInfo.set(bank, {
    sig: fnv(head.subarray(0x14, m.toneEnd)),
    whole: m.needs <= m.bank.bodySize,
  });
  out.banks.push(bank);
  if (seq)
    out.seqs.push({
      ...at(where, {format: "Square MIDI", family: "mpk"}, ctx.origin, off),
      seq,
      title: "BGM " + m.songId,
      tag: off,
    });
}

// A few hMPK banks carry only the start of their samples: the game reuses a twin bank's, so the song takes the twin.
function borrowMpk(out: ScanResult): void {
  const full = new Map<number, FoundBank>();
  for (const b of out.banks) {
    const i = mpkInfo.get(b);
    if (i?.whole) full.set(i.sig, b);
  }
  out.banks = out.banks.filter((b) => {
    const i = mpkInfo.get(b);
    const twin = i && !i.whole ? full.get(i.sig) : undefined;
    if (!twin) return true;
    for (const s of out.seqs) if (s.family === "mpk" && s.tag === b.tag) s.tag = twin.tag;
    return false;
  });
}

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
      ...at(where, {format: "Konami KDT1", family: "kdt"}, ctx.origin, off),
      seq: s.seq,
      part: {set, name},
      title,
    });
  }
}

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
  const a = await readKdt(src, off);
  if (!a) return;
  // The sector padding after a song holds a stale copy of its start, cut off by whatever follows.
  seen.taken.add(a.next);
  out.seqs.push({
    ...at(where, {format: "Konami KDT1", family: "kdt"}, ctx.origin, off),
    seq: gameVolume(a.seq),
  });
}

/**
 * Most Silent Hill songs set every channel volume to 0 and leave it to the game; those play at the
 * 110 the others use.
 */
function gameVolume(seq: Sequence): Sequence {
  const vol = seq.events.filter((e) => e.kind === CC && e.a === 7);
  if (!vol.length || vol.some((e) => e.b > 0)) return seq;
  return {
    ...seq,
    events: seq.events.map((e) => (e.kind === CC && e.a === 7 ? {...e, b: 110} : e)),
  };
}

const SCANNERS = [
  scanSeq,
  scanBank,
  scanVag,
  scanSmds,
  scanWds,
  scanSsBank,
  scanSsSeq,
  scanMpk,
  scanSdsq,
  scanKdt,
  scanAkao,
];

/** Finds and parses every supported sequence, bank and sample in a source. */
export async function scanSource(src: Source, ctx: ScanCtx): Promise<ScanResult> {
  const hits = await findHits(src, ctx.onProgress);
  const out: ScanResult = {banks: [], seqs: [], vags: []};
  for (let i = 0; i < hits.length; i++) {
    const [off, kind] = hits[i];
    try {
      // optilint-disable-next-line await-in-loop -- results are appended in disc order
      await SCANNERS[kind](src, off, ctx, out);
    } catch {
      // Malformed or truncated data at a false-positive signature.
    }
    if (i % 32 === 0) ctx.onProgress?.(0.85 + (0.15 * i) / hits.length);
  }
  tagCopies(out.seqs);
  borrowMpk(out);
  await scanPackedAkao(src, ctx, out);
  finishAkao(out);
  return out;
}
