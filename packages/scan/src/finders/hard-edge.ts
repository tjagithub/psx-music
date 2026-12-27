// Sunsoft's Hard Edge keeps each room's VHs in RM_PACK.BIN and their samples in two other packs.
import {hex, u32} from "@psx/disc/bytes";
import type {DiscFile} from "../finder";
import type {Source} from "../sources";
import {endFit} from "../vb-search";

const SECTOR = 2048;
/** The sector and the size are set at most this many bytes of code apart. */
const REACH = 16 * 4;
const GOOD = 0.9;

interface Read {
  sector: number;
  at: number;
}
interface Vags {
  vagOffsets: number[];
  vagSizes: number[];
  bodySize: number;
}

/** The size that an instruction leaves in a1, or -1; `high` is what `lui a1` set before an `ori`. */
function loadedSize(op: number, low: number, high: number): number {
  if (op === 0x34a5) return high * 0x10000 + low;
  return op === 0x2405 || op === 0x3405 ? low : -1;
}

/** Reads in a pack's code, by size: `addiu a0,v0,SECTOR` (v0: the pack's start), then `li a1,SIZE`. */
export function packReads(d: Uint8Array): Map<number, Read[]> {
  const reads = new Map<number, Read[]>();
  let sector = 0;
  let set = -Infinity;
  let high = 0;
  for (let at = 0; at + 4 <= d.length; at += 4) {
    const w = u32(d, at);
    const op = w >>> 16;
    const low = w & 0xffff;
    if (op === 0x2444 || w === 0x00402021) {
      sector = op === 0x2444 ? low : 0;
      set = at;
      continue;
    }
    if (op === 0x3c05) high = low;
    const size = loadedSize(op, low, high);
    if (size < 0 || at - set > REACH) continue;
    const list = reads.get(size);
    if (list) list.push({sector, at});
    else reads.set(size, [{sector, at}]);
  }
  return reads;
}

interface Packs {
  /** The files with VHs and the code that reads their samples: the rooms, then the program. */
  code: (DiscFile & {reads: Map<number, Read[]>})[];
  samples: {path: string; d: Uint8Array}[];
}

const opened = new WeakMap<Source, Promise<Packs | null>>();

async function open(src: Source, files: DiscFile[]): Promise<Packs | null> {
  const named = (name: string) =>
    files.find((f) => f.path.replace(/^.*\/|;1$/g, "").toUpperCase() === name);
  const room = named("RM_PACK.BIN");
  const program = named("EDGE.EXE");
  const packs = ["ROOM_VB.BIN", "MDL_PACK.BIN", "ALE_PACK.BIN"]
    .map(named)
    .filter((f) => f !== undefined);
  if (!room || packs.length < 2) return null;
  const samples = await Promise.all(
    packs.map(async (f) => ({path: f.path, d: await src.read(f.offset, f.size)})),
  );
  const code = await Promise.all(
    (program ? [room, program] : [room]).map(async (f) =>
      Object.assign({reads: packReads(await src.read(f.offset, f.size))}, f),
    ),
  );
  return {code, samples};
}

export interface RoomVb {
  vb: Uint8Array;
  vbFrom: string;
}

/** The samples of the VH at `off`, or null when it is not in Hard Edge's room pack or program. */
export async function roomVb(
  src: Source,
  files: DiscFile[],
  off: number,
  h: Vags,
): Promise<RoomVb | null> {
  let p = opened.get(src);
  if (!p) opened.set(src, (p = open(src, files)));
  const packs = await p;
  const home = packs?.code.find((f) => off >= f.offset && off < f.offset + f.size);
  return packs && home ? findVb(packs, home, off - home.offset, h) : null;
}

const cut = ({path, d}: Packs["samples"][number], at: number, size: number): RoomVb => ({
  vb: d.subarray(at, at + size),
  vbFrom: path + "@" + hex(at),
});

function findVb(
  {code, samples}: Packs,
  home: Packs["code"][number],
  inner: number,
  h: Vags,
): RoomVb | null {
  const own = [...(home.reads.get(h.bodySize) ?? [])].sort(
    (a, b) => Math.abs(a.at - inner) - Math.abs(b.at - inner),
  );
  const others = code.filter((f) => f !== home).flatMap((f) => f.reads.get(h.bodySize) ?? []);
  for (const r of [...own, ...others]) {
    const at = r.sector * SECTOR;
    const s = samples.find((x) => at + h.bodySize <= x.d.length && endFit(x.d, at, h) >= GOOD);
    if (s) return cut(s, at, h.bodySize);
  }
  return onlySector(samples, h);
}

/** For a VH whose read was not found: the sector where every sample ends right, if only one does. */
function onlySector(samples: Packs["samples"], h: Vags): RoomVb | null {
  if (h.vagSizes.filter((n) => n >= 32).length < 3) return null;
  const hits: RoomVb[] = [];
  for (const s of samples)
    for (let at = 0; at + h.bodySize <= s.d.length; at += SECTOR)
      if (endFit(s.d, at, h) === 1) hits.push(cut(s, at, h.bodySize));
  return hits.length === 1 ? hits[0] : null;
}
