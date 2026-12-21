// FF7 keeps its songs LZS-packed inside field, world and mini-game files, and one sample set in SOUND/INSTR.ALL and INSTR.DAT.
// SOUND/INSTR2.ALL and INSTR2.DAT replace the instruments from its load address on (a choir) for the songs that need it.
import {parseInstrSet} from "@psx/formats/akao-set";
import {hex, u32} from "@psx/disc/bytes";
import {isLzs, unLzs} from "@psx/disc/lzs";
import {addAkaoGlobal, addAkaoSong} from "./akao-scan";
import type {ScanCtx, ScanResult} from "../types";
import type {Source} from "../sources";

const MAX_PACKED = 4 << 20;
const MEDIA = /\.(STR|XA)$/i;
const AKAO = 0x4f414b41;

type Files = NonNullable<ReturnType<NonNullable<ScanCtx["files"]>>>;

/** Adds the sample set of SOUND/INSTR and its INSTR2 overlay; false without the first. */
async function addInstrSets(
  src: Source,
  ctx: ScanCtx,
  files: Files,
  out: ScanResult,
): Promise<boolean> {
  const all = files.find((f) => f.path.toUpperCase() === "SOUND/INSTR.ALL");
  const dat = files.find((f) => f.path.toUpperCase() === "SOUND/INSTR.DAT");
  if (!all || !dat) return false;
  const [allData, datData] = await Promise.all([
    src.read(all.offset, all.size),
    src.read(dat.offset, dat.size),
  ]);
  const set = parseInstrSet(allData, datData);
  if (!set) return false;
  addAkaoGlobal(set, ctx.place(all.offset), ctx.origin, all.offset, out);
  const all2 = files.find((f) => f.path.toUpperCase() === "SOUND/INSTR2.ALL");
  const dat2 = files.find((f) => f.path.toUpperCase() === "SOUND/INSTR2.DAT");
  if (all2 && dat2) {
    const [a2, d2] = await Promise.all([
      src.read(all2.offset, all2.size),
      src.read(dat2.offset, dat2.size),
    ]);
    const first = set.arts.findIndex((a) => !!a && a.start >= u32(a2, 0));
    const over = first > 0 ? parseInstrSet(a2, d2, first) : null;
    if (over) addAkaoGlobal(over, ctx.place(all2.offset), ctx.origin, all2.offset, out);
  }
  return true;
}

/** Adds the songs in one unpacked file that no earlier file held. */
function addPackedSongs(
  d: Uint8Array,
  f: Files[number],
  seen: Set<string>,
  origin: string,
  out: ScanResult,
): void {
  for (let i = 0; i + 0x20 <= d.length; i++) {
    if (d[i] !== 0x41 || u32(d, i) !== AKAO) continue;
    const key = hex(u32(d, i + 4)) + hex(u32(d, i + 10)) + hex(u32(d, i + 12));
    if (seen.has(key)) continue;
    const where = {name: `${f.path} (LZS)@${hex(i)}`, file: f.path, inner: i};
    if (addAkaoSong(d, i, where, origin, f.offset, out)) seen.add(key);
  }
}

/**
 * Finds the version 1 sample set, then the songs in every LZS-packed file (each once, though fields
 * repeat them).
 */
export async function scanPackedAkao(src: Source, ctx: ScanCtx, out: ScanResult): Promise<void> {
  const files = ctx.files?.() ?? [];
  if (!(await addInstrSets(src, ctx, files, out))) return;
  const seen = new Set<string>();
  for (const f of files) {
    if (f.size < 0x20 || f.size > MAX_PACKED || MEDIA.test(f.path)) continue;
    // optilint-disable-next-line await-in-loop -- files are read one at a time to bound memory
    if (!isLzs(await src.read(f.offset, 4), f.size)) continue;
    // optilint-disable-next-line await-in-loop -- as above
    const d = unLzs(await src.read(f.offset, f.size));
    addPackedSongs(d, f, seen, ctx.origin, out);
  }
}
