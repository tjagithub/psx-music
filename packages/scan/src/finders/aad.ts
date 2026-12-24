// Crystal Dynamics AAD (Soul Reaver): a "DNSa" sound bank and its "PMSa" samples in BIGFILE.DAT.
import {u16, u32} from "@psx/disc/bytes";
import {AAD_SAMPLES, aadSizes, parseAad} from "@psx/formats/aad";
import {aadSongs} from "@psx/formats/aad-song";
import {vbFit} from "@psx/formats/vab";
import {type Finder, found} from "../finder";
import type {Source} from "../sources";
import type {Place, ScanCtx, ScanResult} from "../types";

const MAX_BANK = 1 << 20;
const SECTOR = 2048;
/** Music codes the level files use. Two more (3f2000, 41e000 on SLES_013.01) fit two codes each. */
const CODES = "al ch ct kn ml pl sk st uc uw wc".split(" ");

/** The game's file-name hash: backwards, without separators; ext is the extension's number. */
export function nameHash(path: string, ext: number): number {
  const c = [...path.toUpperCase()].filter((x) => x !== "\\").reverse();
  let [sum, xor] = [0, 0];
  c.forEach((x, n) => {
    const v = (x.charCodeAt(0) - 0x1a) & 0xff;
    sum += v;
    xor ^= v * n;
  });
  return ((c.length << 27) | (sum << 15) | (xor << 3) | ext) >>> 0;
}

const SND = 4;
const musicHash = (n: string): number => nameHash(`\\kain2\\music\\${n}\\${n}`, SND);

/** Name hash → name: "ma" banks play in the material plane, "sp" in the spectral one. */
const NAMES = new Map(
  [...CODES.flatMap((c) => [c + "ma", c + "sp"]), "uwtr"].map((n) => [musicHash(n), n]),
);

/** Name hashes of the big file's first directory, by position. */
async function directory(src: Source, start: number): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  const head = await src.read(start, 12);
  const at = head.length === 12 ? u32(head, 8) : 0;
  const files = head.length === 12 ? u16(head, 6) : 0;
  if (!at || at > MAX_BANK) return out;
  const d = await src.read(start + at + 4, files * 16);
  for (let o = 0; o + 16 <= d.length; o += 16) out.set(u32(d, o + 8), u32(d, o));
  return out;
}

async function scanBank(
  src: Source,
  off: number,
  ctx: ScanCtx,
  out: ScanResult,
  names: (off: number, where: Place) => Promise<Map<number, number>>,
): Promise<void> {
  const d = await src.read(off, MAX_BANK);
  const bank = parseAad(d);
  if (!bank) return;
  let at = SECTOR;
  while (at + 8 <= d.length && u32(d, at) !== AAD_SAMPLES) at += SECTOR;
  if (at + 8 > d.length) return;
  const vb = await src.read(off + at + 8, u32(d, at + 4));
  const vagSizes = aadSizes(bank, vb.length);
  const {programs, vagOffsets} = bank;
  const where = ctx.place(off);
  const hash = (await names(off, where)).get(where.inner);
  const entry = NAMES.get(hash ?? 0) ?? where.entry;
  const set = entry ?? "Music 0x" + where.inner.toString(16).toUpperCase();
  const extra = {format: "AAD", family: "aad", ...(entry ? {entry} : {})};
  out.banks.push({
    ...found(where, extra, ctx.origin, off),
    programs,
    vagOffsets,
    vagSizes,
    mvol: 127,
    vb,
    vbFrom: "",
    fit: vbFit(vb, 0, {vagOffsets, vagSizes}),
    tag: off,
  });
  const songs = aadSongs(bank);
  for (const {name, seq} of songs) {
    const part = {set, name: songs.length > 1 ? name : set};
    out.seqs.push({...found(where, extra, ctx.origin, off), seq, tag: off, part});
  }
}

export const aad: Finder = {
  name: "aad",
  version: 1,
  sigs: ["DNSa"],
  start: (src, ctx, out) => {
    const dirs = new Map<string, Promise<Map<number, number>>>();
    const names = (off: number, p: Place): Promise<Map<number, number>> => {
      const known = dirs.get(p.file);
      if (known) return known;
      const read = directory(src, off - p.inner);
      dirs.set(p.file, read);
      return read;
    };
    return {hit: (off) => scanBank(src, off, ctx, out, names)};
  },
};
