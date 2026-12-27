// Metal Gear Solid STAGE.DIR (the per-stage archive) and its .sw wave banks.
// Layouts: psx-spx "CDROM File Archive STAGE.DIR", checked on the PAL disc (docs/konami-mgs.md).
import {ascii, u16, u32, u32be} from "@psx/disc/bytes";
import {DRUM_NOTE, DRUMS} from "./mgs-track";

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

/** The note, as a fraction, that plays a sample at 44100 Hz, from its note and tune bytes. */
export interface Tuning {
  root(note: number, tune: number): number;
}
const signed = (v: number): number => (v << 24) >> 24;
const MGS1: Tuning = {root: (note, tune) => UNITY - signed(note) - signed(tune) / 256};
/** MGS2's 0x1000 is the SPU2's 48000 Hz, and its tune has no sign (0xae44 in iop_main.irx). */
export const MGS2_TUNING: Tuning = {
  root: (note, tune) => UNITY - 12 * Math.log2(48000 / 44100) - signed(note) - tune / 256,
};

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
function instrument(p: Uint8Array, tuning: Tuning): MgsInstrument {
  const [note, tune, aMode, ar, dr, sMode, sr, sl, rMode, rr, pan, cut] = p;
  const root = tuning.root(note, tune);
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

/** A placeholder sample: only zero data up to the block with the end flag. */
export function silent(d: Uint8Array): boolean {
  for (let o = 0; o + 16 <= d.length; o += 16) {
    if (d.subarray(o + 2, o + 16).some(Boolean)) return false;
    if (d[o + 1] & 1) break;
  }
  return true;
}

const PROGRAM = new Set([0xd2, 0xd3, 0xd4]);
const TRANSPOSE = 0xdf;

/**
 * Adds the notes a .se effect file plays on each instrument. Events are [velocity, gate, step,
 * note].
 */
export function parseSe(d: Uint8Array, into: Map<number, number[]>, drums = DRUMS): void {
  let inst = -1;
  let trans = 0;
  const add = (i: number, note: number) => {
    const list = into.get(i);
    if (list) list.push(note);
    else into.set(i, [note]);
  };
  // a 0x800 table of effects comes first
  for (let p = 0x800; p + 4 <= d.length; p += 4) {
    const [vel, , arg, note] = d.subarray(p, p + 4);
    if (note === 0 || note === 0xff) {
      inst = -1;
      trans = 0;
    } else if (PROGRAM.has(note)) inst = arg;
    else if (note === TRANSPOSE) trans = (arg << 24) >> 24;
    else if (note < 0x80 && vel) {
      if (note >= DRUM_NOTE) add(drums + note - DRUM_NOTE, 36 + trans);
      else if (inst >= 0) add(inst, note + trans);
    }
  }
}

export interface MgsWaves {
  /** Driver instrument number of the first entry (0 common, 128 and 192 per stage). */
  first: number;
  /** One per instrument, with its sample's place in body. */
  entries: (MgsInstrument & {offset: number})[];
  body: Uint8Array;
  /** Entries from the one at `from` are numbered from `first` instead: MGS2's drums. */
  drums?: {from: number; first: number};
}

/** A .sw bank: [first x16][table size] table [SPU address][body size] ADPCM, big-endian heads. */
export function parseSw(d: Uint8Array, tuning = MGS1): MgsWaves | null {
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
    entries.push({offset, ...instrument(d.subarray(p + 4, p + 16), tuning)});
  }
  return {first: first / 16, entries, body: d.subarray(table + 32, table + 32 + size)};
}
