// Sony's SShd banks and SSsq songs, which sit in SS archives with a block directory.
import {u32} from "@psx/disc/bytes";
import {parseSShd, parseSSsq} from "@psx/formats/sss";
import {vbFit} from "@psx/formats/vab";
import type {FoundSeq, Place, ScanCtx, ScanResult} from "../types";
import {type Finder, fnv, found} from "../finder";
import type {Source} from "../sources";
type Scan = (src: Source, off: number, ctx: ScanCtx, out: ScanResult) => Promise<void>;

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
    ...found(where, {format: b.format, family: "sss"}, ctx.origin, start),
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
  const song: FoundSeq = {
    ...found(ctx.place(start), {format: "Sony SSsq", family: "sss"}, ctx.origin, start),
    seq,
    tag: dir?.start,
  };
  seqHash.set(song, fnv(d.subarray(16, seq.byteLength)));
  out.seqs.push(song);
}

const BY_SIG: Record<string, Scan> = {SShd: scanSsBank, SSsq: scanSsSeq};

export const sss: Finder = {
  name: "sss",
  sigs: Object.keys(BY_SIG),
  start: (src, ctx, out) => ({
    hit: (off, sig) => BY_SIG[sig](src, off, ctx, out),
    finish: () => tagCopies(out.seqs),
  }),
};
