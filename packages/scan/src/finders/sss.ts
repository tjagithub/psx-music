// Sony's SShd banks and SSsq songs, which sit in SS archives with a block directory.
import {u32} from "@psx/disc/bytes";
import {parseSShd, parseSSsq} from "@psx/formats/sss";
import {vbFit} from "@psx/formats/vab";
import type {FoundSeq, Place, ScanCtx, ScanResult} from "../types";
import {type DiscFile, type Finder, fnv, found, gamePrograms} from "../finder";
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

// Alundra 2 packs put the body right after the header, padded to 4: bare, or behind its size.
async function packedBody(src: Source, end: number, size: number): Promise<number | null> {
  const at = end + ((4 - (end % 4)) % 4);
  const d = await src.read(at, 20);
  if (d.length < 20) return null;
  if (u32(d, 0) === size) return at + 4;
  // A bare body opens on the silent ADPCM block.
  return d.subarray(0, 16).every((x) => x === 0) ? at : null;
}

// A pack's directory lists each header and then its samples; the header's entry may be padded.
async function tableBody(
  src: Source,
  ctx: ScanCtx,
  where: Place,
  start: number,
  headerSize: number,
): Promise<number | null> {
  const f = ctx.files?.().find((x) => x.path === where.file);
  if (!f) return null;
  const d = await src.read(f.offset, Math.min(f.size, 0x10000));
  const rel = start - f.offset;
  for (let o = 0; o + 8 <= d.length; o += 4) {
    const gap = u32(d, o + 4) - rel - headerSize;
    if (u32(d, o) === rel && gap >= 0 && gap < 2048) return f.offset + u32(d, o + 4);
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
    ?? (await siblingBody(src, ctx, where, b.bodySize))
    ?? (await tableBody(src, ctx, where, start, b.headerSize))
    ?? (await packedBody(src, start + b.headerSize, b.bodySize));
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

// Outside a directory block, a song's own bank is the one that starts where the song ends.
function tagNeighbours(out: ScanResult): void {
  for (const s of out.seqs) {
    if (s.family !== "sss" || s.tag !== undefined) continue;
    const end = s.offset + s.seq.byteLength;
    const bank = out.banks.find(
      (b) => b.family === "sss" && b.file === s.file && b.offset >= end && b.offset - end < 2048,
    );
    if (bank && bank.tag === undefined) bank.tag = s.tag = bank.offset;
  }
}

// The game's sound setup: SetReverbModeType(mode), then SetReverbDepth(depth, depth).
function setupReverb(exe: Uint8Array): {type: number; depth: number} | null {
  for (let o = 0; o + 20 <= exe.length; o += 4) {
    const [jal, mode, depth, jal2, move] = [0, 4, 8, 12, 16].map((k) => u32(exe, o + k));
    if (jal >>> 26 !== 3 || jal2 >>> 26 !== 3 || move !== 0x00802821) continue;
    if (mode >>> 16 !== 0x2404 || depth >>> 16 !== 0x2404) continue;
    const [type, d] = [mode & 0xffff, depth & 0xffff];
    if (type < 10 && d < 128) return {type, depth: d << 8};
  }
  return null;
}

const folder = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);

// Each song takes the setting of the closest program above it; compilation discs hold several games.
async function setReverb(src: Source, programs: DiscFile[], songs: FoundSeq[]): Promise<void> {
  const setups = await Promise.all(
    programs.map(async (f) => ({
      dir: folder(f.path),
      reverb: setupReverb(await src.read(f.offset, f.size)),
    })),
  );
  setups.sort((a, b) => b.dir.length - a.dir.length);
  for (const s of songs) {
    const own = setups.find((x) => x.reverb && s.file.startsWith(x.dir));
    if (own?.reverb) s.seq.reverb = own.reverb;
  }
}

const BY_SIG: Record<string, Scan> = {SShd: scanSsBank, SSsq: scanSsSeq};

export const sss: Finder = {
  name: "sss",
  version: 1,
  sigs: Object.keys(BY_SIG),
  start: (src, ctx, out) => ({
    hit: (off, sig) => BY_SIG[sig](src, off, ctx, out),
    finish: async () => {
      tagCopies(out.seqs);
      tagNeighbours(out);
      // again: an identical song may only now have a tag to share
      tagCopies(out.seqs);
      const songs = out.seqs.filter((s) => s.family === "sss");
      if (songs.length > 0) await setReverb(src, gamePrograms(ctx.files?.() ?? []), songs);
    },
  }),
};
