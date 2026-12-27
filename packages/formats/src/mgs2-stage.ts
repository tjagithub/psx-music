// Metal Gear Solid 2 STAGE.DAT: the encrypted tables that say where each stage's files are.
// Cipher from MGDecrypt (github.com/kellymoen/MGDecrypt); layout in docs/konami-mgs2.md.
import {ascii, u16, u32} from "@psx/disc/bytes";

const SECTOR = 2048;
const STEP = 0x02e90edd;
/** The section that holds a stage's wave banks, effects and songs. It is not encrypted. */
const SOUND = 0x7f000010;
/** The root key, then the encrypted stage count and fields of unknown use. */
export const ROOT_HEAD = 16;
const ROW = 12;
const MAX_STAGES = 1024;
const MAX_ENTRIES = 8192;

/** A decrypted copy: each u32 is XORed with a key that steps by STEP and `add`. */
function decrypt(d: Uint8Array, key: number, add: number): Uint8Array {
  const out = new Uint8Array(d.length & ~3);
  const v = new DataView(out.buffer);
  for (let i = 0; i < out.length; i += 4) {
    v.setUint32(i, u32(d, i) ^ key, true);
    key = (Math.imul(key, STEP) + add) | 0;
  }
  return out;
}

const root = (d: Uint8Array): Uint8Array => decrypt(d.subarray(4), u32(d, 0), u32(d, 0) ^ 0xf0f0);

/** Bytes of the stage list, from the first ROOT_HEAD bytes of the file; 0 if this is no such file. */
export function mgs2ListSize(head: Uint8Array): number {
  if (head.length < ROOT_HEAD) return 0;
  const n = u16(root(head), 4);
  return n && n <= MAX_STAGES ? ROOT_HEAD + n * ROW : 0;
}

export interface Mgs2Stage {
  name: string;
  /** Bytes from the start of the file. */
  offset: number;
  size: number;
}

/** The stages of a file of `size` bytes, from its list; empty if a row makes no sense. */
export function parseMgs2Stages(list: Uint8Array, size: number): Mgs2Stage[] {
  const d = root(list).subarray(ROOT_HEAD - 4);
  const rows: {name: string; offset: number}[] = [];
  for (let p = 0; p + ROW <= d.length; p += ROW)
    rows.push({name: ascii(d, p, 8), offset: u32(d, p + 8) * SECTOR});
  const ok = rows.every(
    ({name, offset}, i) =>
      /^\w+$/.test(name) && offset < size && (i === 0 || offset > rows[i - 1].offset),
  );
  return ok ? rows.map((r, i) => ({...r, size: (rows[i + 1]?.offset ?? size) - r.offset})) : [];
}

/** The game's 24-bit hash of a name. */
function nameHash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (((h << 5) | (h >>> 19)) + s.charCodeAt(i)) & 0xffffff;
  return h;
}

/** Bytes of music, which end the stage `name`, from the stage's first bytes and the file's list. */
export function mgs2SoundSize(name: string, head: Uint8Array, list: Uint8Array): number {
  const h = nameHash(name) * 129;
  const d = decrypt(head, (h + u32(list, 0) + 0xa78925d9) | 0, (h + 0x7a88fb59) | 0);
  const n = u32(d, 0);
  if (n > MAX_ENTRIES) return 0;
  // the other files are packed, so offsets say where they are unpacked; for the music it is the size
  for (let p = 4; p < 4 + n * 8 && p + 8 <= d.length; p += 8)
    if (u32(d, p) === SOUND) return u32(d, p + 4);
  return 0;
}
