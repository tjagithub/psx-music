// Metal Gear Solid STAGE.DIR (the per-stage archive) and its .sw wave banks.
// Layouts: psx-spx "CDROM File Archive STAGE.DIR", checked on the PAL disc (docs/konami-mgs.md).
import {ascii, u16, u32, u32be} from "@psx/disc/bytes";

export const STAGE_SECTOR = 2048;

export interface StageFolder {
  name: string;
  /** Byte offset of the folder's file table in STAGE.DIR. */
  offset: number;
}

export interface StageFile {
  id: number;
  /** Family and type letters: "sw" wave bank, "sm" and "se" sound data. */
  kind: string;
  offset: number;
  size: number;
}

/** Bytes of the folder list at the start of STAGE.DIR, from its first four bytes; 0 if unlikely. */
export function stageListSize(d: Uint8Array): number {
  const n = u32(d, 0);
  return n && n % 12 === 0 && n <= 12 * 4096 ? n + 4 : 0;
}

export function parseStageList(d: Uint8Array): StageFolder[] {
  const out: StageFolder[] = [];
  for (let p = 4; p + 12 <= stageListSize(d); p += 12)
    out.push({
      name: ascii(d, p, 8).replace(/\0.*$/, ""),
      offset: u32(d, p + 8) * STAGE_SECTOR,
    });
  return out;
}

const sectors = (n: number): number => Math.ceil(n / STAGE_SECTOR) * STAGE_SECTOR;

/** Files of the folder whose table sector is d. Their data follows the table, in table order. */
export function parseStageFolder(d: Uint8Array, offset: number): StageFile[] {
  const out: StageFile[] = [];
  let at = offset + STAGE_SECTOR;
  for (let p = 4; p + 8 <= STAGE_SECTOR && d[p + 2]; p += 8) {
    const size = u32(d, p + 4);
    // "c" files are packed together and list offsets; the closing entry holds their total size.
    if (d[p + 2] === 0x63) {
      if (d[p + 3] === 0xff) at += sectors(size);
      continue;
    }
    out.push({id: u16(d, p), kind: String.fromCharCode(d[p + 2], d[p + 3]), offset: at, size});
    at += sectors(size);
  }
  return out;
}

/** Note whose driver pitch is 0x1000 (44100 Hz), before the sample's own root and tune. */
const UNITY = 47.21;
/** Sustain direction and curve, as ADSR2 bits: linear and exp falling, linear and exp rising. */
const SUSTAIN = [0x4000, 0xc000, 0, 0x8000];

export interface MgsInstrument {
  center: number;
  shift: number;
  adsr1: number;
  adsr2: number;
  vol: number;
  pan: number;
}

// The driver's WAVE_W after the address: note, tune, attack mode/rate, decay, sustain
// mode/rate/level, release mode/rate, pan (10 is centre), volume cut. Rates are inverted.
function instrument(p: Uint8Array): MgsInstrument {
  const [note, tune, aMode, ar, dr, sMode, sr, sl, rMode, rr, pan, cut] = p;
  const root = UNITY - ((note << 24) >> 24) - ((tune << 24) >> 24) / 256;
  const fine = Math.round((Math.ceil(root) - root) * 128);
  return {
    center: Math.ceil(root) - (fine >> 7),
    shift: fine & 127,
    adsr1: (aMode ? 0x8000 : 0) | ((~ar & 0x7f) << 8) | ((~dr & 0xf) << 4) | (sl & 0xf),
    adsr2: SUSTAIN[Math.min(sMode, 3)] | ((~sr & 0x7f) << 6) | (rMode ? 0x20 : 0) | (~rr & 0x1f),
    vol: Math.max(0, 127 - cut),
    pan: Math.min(127, Math.round((pan * 127) / 20)),
  };
}

export interface MgsWaves {
  /** Driver instrument number of the first entry (0 common, 128 and 192 per stage). */
  first: number;
  /** One per instrument, with its sample's place in body. */
  entries: (MgsInstrument & {offset: number})[];
  body: Uint8Array;
}

/** A .sw bank: [first x16][table size] table [SPU address][body size] ADPCM, big-endian heads. */
export function parseSw(d: Uint8Array): MgsWaves | null {
  if (d.length < 48) return null;
  const first = u32be(d, 0);
  const table = u32be(d, 4);
  if (first % 16 || !table || table % 16 || table + 32 > d.length) return null;
  const load = u32be(d, 16 + table);
  const size = u32be(d, 20 + table);
  if (size % 16 || table + 32 + size > d.length) return null;
  const entries: MgsWaves["entries"] = [];
  for (let p = 16; p < 16 + table; p += 16) {
    // table entries hold absolute SPU addresses
    const offset = u32(d, p) - load;
    if (offset < 0 || offset >= size || offset % 16) return null;
    entries.push({offset, ...instrument(d.subarray(p + 4, p + 16))});
  }
  return {first: first / 16, entries, body: d.subarray(table + 32, table + 32 + size)};
}
