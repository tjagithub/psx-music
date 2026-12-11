// Whoopee Camp (Tombi!): .WVD banks hold plain VABs and the songs are plain .SEQ files. The game
// programs list each bank with its song and keep a reverb mode and depth for each area.
import {hex, u32} from "@psx/disc/bytes";
import type {ScanCtx, ScanResult} from "../types";
import {vbFit} from "@psx/formats/vab";
import type {Source} from "../sources";
import {type Finder, found} from "../finder";

type DiscFile = {path: string; offset: number; size: number};
export interface AreaReverb {
  modes: number[];
  /** Depth bytes of each area, one for each sub-area. */
  depths: Uint8Array[];
}

const AREAS = 20;
const HEADER = 0x800;
const TABLE = 0xc;
const bcd = (x: number): number => (x >> 4) * 10 + (x & 15);
const isWvd = (p: string): boolean => /\.WVD(;1)?$/i.test(p);
const isSeq = (p: string): boolean => /\.SEQ(;1)?$/i.test(p);

/** Song path → bank path, from the program's table of disc positions ({BCD m:s:f, size} each). */
export function songBanks(exe: Uint8Array, files: DiscFile[]): Map<string, string> {
  const at = new Map(files.map((f) => [f.offset / 2048, f]));
  const entry = (o: number): DiscFile | undefined => {
    const lba = (bcd(exe[o]) * 60 + bcd(exe[o + 1])) * 75 + bcd(exe[o + 2]) - 150;
    const f = at.get(lba);
    return f && f.size === u32(exe, o + 4) ? f : undefined;
  };
  const out = new Map<string, string>();
  for (let o = HEADER; o + 16 <= exe.length; o += 4) {
    const bank = entry(o);
    if (!bank || !isWvd(bank.path)) continue;
    const song = entry(o + 8);
    if (song && isSeq(song.path)) out.set(song.path, bank.path);
  }
  return out;
}

/** Finds the pointers to each area's depth bytes, which lie just before them; the modes follow. */
export function areaReverb(exe: Uint8Array): AreaReverb | null {
  const base = u32(exe, 0x18);
  for (let o = HEADER; o + AREAS * 8 <= exe.length; o += 4) {
    const self = base + o - HEADER;
    const ptrs: number[] = [];
    for (let i = 0; i < AREAS; i++) {
      const p = u32(exe, o + i * 4);
      if (p >= self || p < self - 0x200 || (i && p <= ptrs[i - 1])) break;
      ptrs.push(p);
    }
    if (ptrs.length < AREAS) continue;
    const modes = Array.from({length: AREAS}, (_, i) => u32(exe, o + (AREAS + i) * 4));
    if (modes.some((m) => m < 1 || m > 9)) continue;
    const depths = ptrs.map((p, i) =>
      exe.slice(p - base + HEADER, (ptrs[i + 1] ?? self) - base + HEADER),
    );
    if (depths.every((d) => d.every((x) => x < 0x80))) return {modes, depths};
  }
  return null;
}

/** The reverb of a song file: S_AR023 plays in area 2, sub-area 3; others keep area 0's. */
export function songReverb(path: string, r: AreaReverb): {type: number; depth: number} | null {
  const m = /S_AR(\d\d)\d?(\d)/i.exec(path);
  const area = m ? Number(m[1]) : 0;
  const depth = r.depths[area]?.[m ? Number(m[2]) : 0];
  return depth === undefined ? null : {type: r.modes[area], depth: depth << 8};
}

/** Sample body of each bank of a .WVD, [start, size] from the file start: a table at 0xC lists them. */
export function wvdBodies(head: Uint8Array): [number, number][] {
  if (head.length < 0x10 || u32(head, 0) !== TABLE) return [];
  const n = u32(head, TABLE) / 4 - 1;
  if (!Number.isInteger(n) || n < 1 || TABLE + (n + 1) * 4 > head.length) return [];
  const at = Array.from({length: n + 1}, (_, i) => TABLE + u32(head, TABLE + i * 4));
  return at.slice(1).map((end, i) => [at[i], end - at[i]]);
}

/** Gives each bank the samples its file names; the general search can only guess where they are. */
async function readBodies(src: Source, files: DiscFile[], out: ScanResult): Promise<void> {
  await Promise.all(
    files
      .filter((f) => isWvd(f.path))
      .map(async (f) => {
        const banks = out.banks
          .filter((b) => b.file === f.path)
          .sort((a, b) => a.offset - b.offset);
        const bodies = wvdBodies(await src.read(f.offset, 0x80));
        if (bodies.length !== banks.length) return;
        await Promise.all(
          banks.map(async (b, i) => {
            const [at, size] = bodies[i];
            if (size !== b.vb.length) return;
            // optilint-disable-next-line typed-array-subarray -- own buffer, so it can be transferred
            b.vb = (await src.read(f.offset + at, size)).slice();
            b.vbFrom = f.path + "@" + hex(at);
            b.fit = vbFit(b.vb, 0, b);
          }),
        );
        // A file that is one sample (the logo's voice) has no song, so list the sample itself.
        const [only] = banks;
        if (banks.length > 1 || only.vagSizes.filter(Boolean).length !== 1) return;
        const i = only.vagSizes.findIndex(Boolean);
        const at = only.vagOffsets[i];
        out.vags.push({
          ...found(
            {name: f.path, file: f.path, inner: 0},
            {format: "VAB sample"},
            only.origin,
            f.offset,
          ),
          rate: 44100,
          data: only.vb.slice(at, at + only.vagSizes[i]),
        });
      }),
  );
}

function tagPairs(pairs: Map<string, string>, out: ScanResult): void {
  // The first bank of a file holds the music; the ones after it hold effects.
  const music = new Map<string, number>();
  for (const b of out.banks) {
    if (!isWvd(b.file) || music.has(b.file)) continue;
    music.set(b.file, b.offset);
    b.tag = b.offset;
  }
  for (const s of out.seqs) {
    const bank = pairs.get(s.file);
    if (bank !== undefined) s.tag = music.get(bank);
  }
}

/** The boot program plays its own song with the same setting as area 0. */
function setReverb(r: AreaReverb, out: ScanResult): void {
  for (const s of out.seqs)
    if (s.family === "sony") s.seq.reverb = songReverb(s.file, r) ?? s.seq.reverb;
}

async function finish(src: Source, ctx: ScanCtx, out: ScanResult): Promise<void> {
  const files = ctx.files?.() ?? [];
  if (!files.some((f) => isWvd(f.path))) return;
  await readBodies(src, files, out);
  for (const f of files) {
    if (!/\.EXE(;1)?$|S[A-Z]{3}_\d{3}\.\d{2}/i.test(f.path) || f.size > 1 << 21) continue;
    // optilint-disable-next-line await-in-loop -- stops at the first program that has the table
    const exe = await src.read(f.offset, f.size);
    const pairs = songBanks(exe, files);
    if (!pairs.size) continue;
    tagPairs(pairs, out);
    const reverb = areaReverb(exe);
    if (reverb) setReverb(reverb, out);
    return;
  }
}

export const wvd: Finder = {
  name: "wvd",
  sigs: [],
  start: (src, ctx, out) => ({hit: async () => {}, finish: () => finish(src, ctx, out)}),
};
