// Sony's PS2 sound banks: an HD header (programs, splits, sample sets, samples, VAG info) and a BD
// body of SPU-ADPCM. Layout: docs/konami-sh2.md; the names follow VGMTrans SonyPS2InstrSet (zlib).
import {u16, u32} from "@psx/disc/bytes";
import type {Program, Tone} from "./vab";

const IECS = 0x53434549;
const VERS = 0x56657273;
const NONE = 0xffffffff;
const SPLIT = 20;
/** The SPU2 runs at 48000 Hz; the player's 0x1000 is 44100 Hz. */
export const SPU2_HZ = 48000;
const PLAYER_HZ = 44100;

export interface HdBank {
  programs: (Program | null)[];
  /** Slot 0 is empty, as in a VAB: samples count from 1. */
  vagOffsets: number[];
  vagSizes: number[];
  headerSize: number;
  bodySize: number;
  /** The SPU2 core its samples play on. */
  core: 0 | 1;
}

const s8 = (d: Uint8Array, o: number): number => (d[o] << 24) >> 24;

/** The entries of a chunk as offsets into the header; -1 for an empty one. */
function entries(d: Uint8Array, chunk: number): number[] {
  const n = u32(d, chunk + 12) + 1;
  if (chunk + 16 + n * 4 > d.length) return [];
  return Array.from({length: n}, (_, i) => {
    const at = u32(d, chunk + 16 + 4 * i);
    return at === NONE ? -1 : chunk + at;
  });
}

/** Where the bank at o starts its header and body sizes, or null if there is none. */
export function hdSizes(d: Uint8Array, o = 0): {header: number; body: number} | null {
  if (o + 0x40 > d.length || u32(d, o) !== IECS || u32(d, o + 4) !== VERS) return null;
  return {header: u32(d, o + 0x1c), body: u32(d, o + 0x20)};
}

interface Tables {
  sets: number[];
  samples: number[];
  vags: number[];
}

/** One sample of a split. The key that plays it at 44100 Hz is not whole, so shift has the rest. */
function readTone(d: Uint8Array, split: number, p: number, vags: number[], semis: number): Tone {
  const vag = u16(d, p);
  const rate = u16(d, vags[vag] + 4);
  const up = semis + s8(d, p + 12) / 128;
  const root = d[p + 11] - 12 * Math.log2(rate / PLAYER_HZ) - up;
  const fine = Math.round((Math.ceil(root) - root) * 128);
  return {
    prior: d[p + 15],
    mode: d[p + 41] & 4,
    vol: (d[split + 16] * d[p + 16]) / 127,
    pan: Math.max(0, Math.min(127, d[split + 17] + d[p + 13] - 64)),
    center: Math.ceil(root) - (fine >> 7),
    shift: fine & 127,
    min: d[split + 2],
    max: d[split + 4],
    vibW: 0,
    vibT: 0,
    porW: 0,
    porT: 0,
    pbmin: u16(d, split + 6) / 128,
    pbmax: u16(d, split + 8) / 128,
    adsr1: u16(d, p + 18),
    adsr2: u16(d, p + 20),
    prog: 0,
    vag: vag + 1,
  };
}

/** The tones of a split: one for each sample of its set, two for a stereo pair. */
function splitTones(d: Uint8Array, at: number, {sets, samples, vags}: Tables, semis: number) {
  const set = sets[u16(d, at)] ?? -1;
  if (set < 0) return [];
  const up = semis + s8(d, at + 18) + s8(d, at + 19) / 128;
  return Array.from({length: d[set + 3]}, (_, i) => samples[u16(d, set + 4 + 2 * i)] ?? -1)
    .filter((p) => p >= 0 && (vags[u16(d, p)] ?? -1) >= 0)
    .map((p) => readTone(d, at, p, vags, up));
}

function readProgram(d: Uint8Array, p: number, index: number, tables: Tables): Program {
  const first = p + u32(d, p);
  const semis = s8(d, p + 8) + s8(d, p + 9) / 128;
  const tones = Array.from({length: d[p + 4]}, (_, i) =>
    splitTones(d, first + i * SPLIT, tables, semis),
  ).flat();
  for (const t of tones) t.prog = index;
  return {index, mvol: d[p + 6], prior: 0, mode: 0, mpan: d[p + 7], tones};
}

/** Parses the header of a bank; the body follows it, or is a file of its own. */
export function parseHd(d: Uint8Array): HdBank | null {
  const size = hdSizes(d);
  if (!size || size.header > d.length) return null;
  const [progs, sets, samples, vags] = [0x24, 0x28, 0x2c, 0x30].map((o) => entries(d, u32(d, o)));
  if (progs.length === 0 || progs.length > 128 || vags.length === 0) return null;
  const programs = progs.map((p, i) =>
    p < 0 || d[p + 5] !== SPLIT ? null : readProgram(d, p, i, {sets, samples, vags}),
  );
  // a sample ends where the next one in the body starts
  const starts = vags.map((v) => (v < 0 ? size.body : u32(d, v)));
  const ends = [...new Set([...starts, size.body])].sort((a, b) => a - b);
  const end = (from: number) => ends.find((e) => e > from) ?? from;
  return {
    programs,
    vagOffsets: [0, ...starts],
    vagSizes: [0, ...starts.map((s) => end(s) - s)],
    headerSize: size.header,
    bodySize: size.body,
    core: samples.some((p) => p >= 0 && d[p + 41] & 0x20) ? 1 : 0,
  };
}
