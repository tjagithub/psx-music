// Sony's own formats: SEQ/SEP songs, VAB banks (their VB bodies found nearby or by search), VAG samples.
import {hex, u16, u32} from "@psx/disc/bytes";
import {END, parseSeq} from "@psx/formats/seq";
import {parseVagHeader} from "@psx/formats/vag";
import {parseVh, vbFit, vhSize} from "@psx/formats/vab";
import type {FoundBank, Place, ScanCtx, ScanResult, SongUse} from "../types";
import {roomVb} from "./hard-edge";
import {readBoxedVh, readCutVb, readPackedPair} from "./sony-packed";
import {endFit, VbIndex, vbStart} from "../vb-search";
import type {Source} from "../sources";
import {type Finder, found} from "../finder";

type Scan = (src: Source, off: number, ctx: ScanCtx, out: ScanResult) => Promise<void>;

async function scanSeq(src: Source, off: number, ctx: ScanCtx, out: ScanResult): Promise<void> {
  let d = await src.read(off, 1 << 16);
  let seqs = parseSeq(d, 0, true);
  if (seqs.length === 0 || seqs.at(-1)!.events.at(-1)?.kind !== END) {
    if (d.length === 1 << 16) d = await src.read(off, 1 << 20);
    const again = parseSeq(d, 0, false);
    if (again.length >= seqs.length) seqs = again;
  }
  const where = ctx.place(off);
  const format = u32(d, 4) === 0x01000000 ? "SEQ" : "SEP";
  // Hard Edge: a bank comes before its songs and has their offset as its tag
  const tag = out.banks.find((b) => b.family === "sony" && b.tag === off)?.tag;
  for (const seq of seqs)
    out.seqs.push({
      ...found(where, {format}, ctx.origin, off),
      seq,
      ...(tag !== undefined && {tag}),
      uses: packUse(where.file, out),
    });
}

/** Vandal Hearts has one numbered sound pack per scene; their songs are listed together. */
const PACK = /(^|\/)SD_(S\d\d)\.BIN$/i;

function packUse(file: string, out: ScanResult): SongUse[] | undefined {
  const stage = PACK.exec(file)?.[2];
  if (!stage) return;
  const slot = out.seqs.filter((s) => s.file === file).length + 1;
  return [{stage, slot, list: file.replace(PACK, "$1SD_S*.BIN")}];
}

type Vh = NonNullable<ReturnType<typeof parseVh>>;
interface Body {
  vb: Uint8Array;
  vbFrom: string;
  fit: number;
  tag?: number;
}

/** The VB of the VH at off: in a companion file, after the VH, or found elsewhere in its file. */
async function bankBody(
  src: Source,
  off: number,
  size: number,
  h: Vh,
  ctx: ScanCtx,
  where: Place,
): Promise<Body> {
  if (where.fileSize !== undefined && where.fileSize <= size + 64 && ctx.findVb) {
    const r = await ctx.findVb(where, h.bodySize);
    if (r) return {vb: r.data, vbFrom: r.name, fit: vbFit(r.data, 0, h)};
  }
  const room = await roomVb(src, ctx.files?.() ?? [], off, h);
  // a room's code opens the songs right after the VH with the bank it just loaded
  if (room) return {...room, fit: vbFit(room.vb, 0, h), tag: off + size};
  const [vb, fit] = await locateVb(src, off + size, h);
  if (endFit(vb, 0, h) < 0.5) {
    const idx = await fileIndex(src, ctx, where);
    const hit = idx?.find(h, off + size);
    if (idx && hit) {
      const near = await src.read(hit.at, h.bodySize + 16);
      const skip = vbStart(near, 0, h);
      const moved = near.subarray(skip, skip + h.bodySize);
      const vbFrom = (where.file || ctx.origin) + "@" + hex(hit.at + skip - idx.start);
      return {vb: moved, vbFrom, fit: vbFit(moved, 0, h)};
    }
  }
  return {vb, vbFrom: "inline", fit};
}

// Konami KCET games wrap each VAB in an "SD0n" container; its songs are KDT1, not SEQ.
async function inSdBox(src: Source, off: number): Promise<boolean> {
  const sd = off >= 0x20 ? await src.read(off - 0x20, 0x20) : null;
  return sd !== null && sd[0] === 0x53 && sd[1] === 0x44 && sd[2] === 0x30;
}

/** Adds the bank of a demo scene's box around the "pBAV" at off, if it is one. */
async function scanBoxed(src: Source, off: number, ctx: ScanCtx, out: ScanResult): Promise<void> {
  const p = await readBoxedVh(src, off);
  const h = p && parseVh(p.vh, 0);
  if (!h) return;
  const vb = await src.read(p.vbAt, h.bodySize);
  const bank = await readBank(src, off, h, ctx, {vb, vbFrom: "inline", fit: vbFit(vb, 0, h)});
  out.banks.push(p.seqAt === undefined ? bank : {...bank, tag: p.seqAt});
}

/** Adds the bank and song of a pack around the "pBAV" at off, if it is one. */
async function scanPacked(src: Source, off: number, ctx: ScanCtx, out: ScanResult): Promise<void> {
  const p = await readPackedPair(src, off);
  const h = p && parseVh(p.vh, 0);
  if (!h) return scanBoxed(src, off, ctx, out);
  const where = ctx.place(off);
  for (const seq of parseSeq(p.seq, 0, false))
    out.seqs.push({...found(where, {format: "SEQ"}, ctx.origin, off), seq, tag: off});
  let body: Body;
  if (p.vbAt === undefined) body = await bankBody(src, off, p.end - off, h, ctx, where);
  else {
    const vb = await readCutVb(src, p.vbAt, h.bodySize);
    body = {vb, vbFrom: "inline", fit: vbFit(vb, 0, h)};
  }
  out.banks.push({...(await readBank(src, off, h, ctx, body)), tag: off});
}

async function scanBank(src: Source, off: number, ctx: ScanCtx, out: ScanResult): Promise<void> {
  const ps = u16(await src.read(off, 32), 18);
  const size = vhSize(ps);
  const h = ps < 1 || ps > 128 ? null : parseVh(await src.read(off, size), 0);
  if (!h) return scanPacked(src, off, ctx, out);
  const body = await bankBody(src, off, size, h, ctx, ctx.place(off));
  const bank = await readBank(src, off, h, ctx, body);
  out.banks.push(body.tag === undefined ? bank : {...bank, tag: body.tag});
}

/** The bank of the VH at off, with the samples in `body`. */
async function readBank(
  src: Source,
  off: number,
  h: Vh,
  ctx: ScanCtx,
  {vb, vbFrom, fit}: Body,
): Promise<FoundBank> {
  const where = ctx.place(off);
  const kdt = await inSdBox(src, off);
  const body = new Uint8Array(h.bodySize);
  body.set(vb.subarray(0, h.bodySize));
  return {
    ...found(where, {format: "VAB v" + h.version, family: kdt ? "kdt" : "sony"}, ctx.origin, off),
    programs: h.programs,
    vagOffsets: h.vagOffsets,
    vagSizes: h.vagSizes,
    mvol: h.mvol || 127,
    vb: body,
    vbFrom,
    fit,
  };
}

const indexes = new WeakMap<Source, Map<number, Promise<VbIndex | null>>>();

/** End-block index of the file holding `where`, once per scan (the whole source off a disc). */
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
  best = vbStart(d, best, h);
  return [d.subarray(best, best + h.bodySize), bestFit];
}

async function scanVag(src: Source, off: number, ctx: ScanCtx, out: ScanResult): Promise<void> {
  const h = parseVagHeader(await src.read(off, 48), 0);
  if (!h) return;
  // optilint-disable-next-line typed-array-subarray -- own buffer, so it can be transferred
  const data = (await src.read(off + 48, h.dataSize)).slice();
  const where = ctx.place(off);
  const name = h.name ? where.name + " (" + h.name + ")" : where.name;
  out.vags.push({...found(where, {name, format: "VAG"}, ctx.origin, off), rate: h.rate, data});
}

const BY_SIG: Record<string, Scan> = {pQES: scanSeq, pBAV: scanBank, VAGp: scanVag};

export const sony: Finder = {
  name: "sony",
  version: 3,
  sigs: Object.keys(BY_SIG),
  start: (src, ctx, out) => ({
    hit: (off, sig) => BY_SIG[sig](src, off, ctx, out),
  }),
};
