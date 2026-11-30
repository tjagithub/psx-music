// Akai S1000/S3000 CD-ROM reader: partitions -> volumes -> files, and S1000 sample headers.
import type {Source} from "../../src/scan/sources";

export const BLOCK = 8192;
const CH = "0123456789 ABCDEFGHIJKLMNOPQRSTUVWXYZ#+-.";
export const akaiName = (b: Uint8Array): string =>
  Array.from(b, (c) => CH[c] ?? "?")
    .join("")
    .trimEnd();
const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u24 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16);

export interface AkaiFile {
  partition: number;
  volume: string;
  name: string;
  type: number;
  size: number;
  block: number;
}
export interface Partition {
  index: number;
  offset: number;
  blocks: number;
  fat: Uint16Array;
  volumes: {name: string; type: number; block: number}[];
}

/** A real partition header lists volumes of type 0-3 whose names use only Akai characters. */
function validVolumes(h: Uint8Array): boolean {
  let any = false;
  for (let o = 0xca; o < 0xca + 100 * 16; o += 16) {
    const type = u16(h, o + 12);
    if (type > 3 || h.subarray(o, o + 12).some((c) => c >= CH.length)) return false;
    any ||= type > 0;
  }
  return any;
}

export async function partitions(src: Source): Promise<Partition[]> {
  const out: Partition[] = [];
  for (let off = 0; off + BLOCK <= src.size;) {
    const h = await src.read(off, 3 * BLOCK);
    const blocks = u16(h, 0);
    if (!blocks || off + blocks * BLOCK > src.size + BLOCK || !validVolumes(h)) break;
    const volumes = [];
    for (let o = 0xca; o < 0xca + 100 * 16; o += 16) {
      const type = u16(h, o + 12);
      if (type) volumes.push({name: akaiName(h.subarray(o, o + 12)), type, block: u16(h, o + 14)});
    }
    const fat = new Uint16Array(blocks);
    for (let i = 0; i < blocks; i++) fat[i] = u16(h, 0x70a + 2 * i);
    out.push({index: out.length, offset: off, blocks, fat, volumes});
    off += blocks * BLOCK;
  }
  return out;
}

export async function files(src: Source, p: Partition): Promise<AkaiFile[]> {
  const out: AkaiFile[] = [];
  for (const v of p.volumes) {
    const d = await src.read(p.offset + v.block * BLOCK, 2 * BLOCK);
    const n = v.type === 1 ? 125 : 512;
    for (let i = 0; i < n && (i + 1) * 24 <= d.length; i++) {
      const o = i * 24;
      if (d.subarray(o, o + 12).every((c) => c === 0)) continue;
      out.push({
        partition: p.index,
        volume: v.name,
        name: akaiName(d.subarray(o, o + 12)),
        type: d[o + 16],
        size: u24(d, o + 17),
        block: u16(d, o + 20),
      });
    }
  }
  return out;
}

/** A file's bytes, following the partition FAT from its first block. */
export async function readFile(src: Source, p: Partition, f: AkaiFile): Promise<Uint8Array> {
  const out = new Uint8Array(f.size);
  let b = f.block;
  for (let at = 0; at < f.size && b > 0 && b < p.blocks;) {
    const n = Math.min(BLOCK, f.size - at);
    // optilint-disable-next-line await-in-loop -- each block address comes from the FAT entry before it
    out.set(await src.read(p.offset + b * BLOCK, n), at);
    at += n;
    b = p.fat[b] & 0x3fff ? p.fat[b] : 0;
    if (p.fat[b] === undefined) break;
  }
  return out;
}
