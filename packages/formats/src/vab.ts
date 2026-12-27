import {s16, u16, u32} from "@psx/disc/bytes";

// VAB = VH (header: programs, tone attributes, sample size table) + VB (concatenated SPU-ADPCM samples).
/** A sample number as shown: slot 0 of every bank is empty, so the first sample is 0. */
export const sampleNo = (vag: number): number => vag - 1;

export interface Tone {
  prior: number;
  mode: number;
  vol: number;
  pan: number;
  center: number;
  shift: number;
  min: number;
  max: number;
  vibW: number;
  vibT: number;
  porW: number;
  porT: number;
  pbmin: number;
  pbmax: number;
  /** Driver vibrato waveform index (SShd tones with the vibrato flag). */
  lfo?: number;
  /** Place in the program's tone block, when unusable tones before it were left out. */
  slot?: number;
  /** Repeat address the driver writes itself, for samples without a loop-start flag. */
  loop?: number;
  /** Bytes into the sample that playback starts at. */
  skip?: number;
  adsr1: number;
  adsr2: number;
  prog: number;
  vag: number;
}

export interface Program {
  index: number;
  mvol: number;
  prior: number;
  mode: number;
  mpan: number;
  tones: Tone[];
}

export interface VabHeader {
  version: number;
  id: number;
  fsize: number;
  ps: number;
  ts: number;
  vs: number;
  mvol: number;
  pan: number;
  programs: (Program | null)[];
  vagOffsets: number[];
  vagSizes: number[];
  headerSize: number;
  bodySize: number;
}

export const VAB_MAGIC = 0x56414270; // "pBAV" as a little-endian u32
export const vhSize = (ps: number): number => 32 + 2048 + ps * 512 + 512;

function readTone(d: Uint8Array, o: number): Tone {
  return {
    prior: d[o],
    mode: d[o + 1],
    vol: d[o + 2],
    pan: d[o + 3],
    center: d[o + 4],
    shift: d[o + 5],
    min: d[o + 6],
    max: d[o + 7],
    vibW: d[o + 8],
    vibT: d[o + 9],
    porW: d[o + 10],
    porT: d[o + 11],
    pbmin: d[o + 12],
    pbmax: d[o + 13],
    adsr1: u16(d, o + 16),
    adsr2: u16(d, o + 18),
    prog: s16(d, o + 20),
    vag: s16(d, o + 22),
  };
}

interface RawProg {
  tones: number;
  mvol: number;
  prior: number;
  mode: number;
  mpan: number;
}

/** Program i's usable tones in a block; score counts those that name it. */
function readBlock(d: Uint8Array, at: number, n: number, vs: number, i: number) {
  const tones: Tone[] = [];
  let score = 0;
  for (let k = 0; k < n; k++) {
    const t = readTone(d, at + k * 32);
    if (t.vag < 1 || t.vag > vs || t.min > t.max) continue;
    if (t.prog === i) score++;
    if (k !== tones.length) t.slot = k;
    tones.push(t);
  }
  return {tones, score};
}

// Tone blocks (16 x 32 bytes) are normally packed in order of non-empty programs; some
// files index them by program number instead. Both layouts are tried and scored.
function layout(
  d: Uint8Array,
  progs: RawProg[],
  toneBase: number,
  ps: number,
  vs: number,
  packed: boolean,
) {
  const programs: (Program | null)[] = Array.from({length: 128}, () => null);
  let block = 0;
  let score = 0;
  for (let i = 0; i < 128; i++) {
    const p = progs[i];
    const n = Math.min(p.tones, 16);
    if (n === 0) continue;
    const b = packed ? block++ : i;
    if (b >= ps) continue;
    const read = readBlock(d, toneBase + b * 512, n, vs, i);
    score += read.score;
    const {tones} = read;
    if (tones.length > 0)
      programs[i] = {index: i, mvol: p.mvol, prior: p.prior, mode: p.mode, mpan: p.mpan, tones};
  }
  return {programs, score};
}

/** Packs envelope fields into the SPU ADSR1/ADSR2 register pair. */
export function adsrRegs(
  am: number,
  ar: number,
  dr: number,
  sl: number,
  sm: number,
  sd: number,
  sr: number,
  rm: number,
  rr: number,
): [number, number] {
  const a1 = ((am & 1) << 15) | ((ar & 0x7f) << 8) | ((dr & 0xf) << 4) | (sl & 0xf);
  const a2 =
    ((sm & 1) << 15) | ((sd & 1) << 14) | ((sr & 0x7f) << 6) | ((rm & 1) << 5) | (rr & 0x1f);
  return [a1, a2];
}

/** A tone with neutral defaults, for formats that only store some of the fields. */
export function makeTone(t: Partial<Tone> & {vag: number}): Tone {
  return {
    prior: 0,
    mode: 0,
    vol: 127,
    pan: 64,
    center: 60,
    shift: 0,
    min: 0,
    max: 127,
    vibW: 0,
    vibT: 0,
    porW: 0,
    porT: 0,
    pbmin: 2,
    pbmax: 2,
    adsr1: 0x80ff,
    adsr2: 0x5fc8,
    prog: 0,
    ...t,
  };
}

/** Sample offsets/sizes for a table of start offsets: each sample runs to the next higher start. */
export function sampleSpans(starts: number[], body: number): number[] {
  const sorted = [...new Set(starts)].filter((s) => s < body).sort((a, b) => a - b);
  return starts.map((s) => {
    const next = sorted.find((x) => x > s);
    return s < body ? (next ?? body) - s : 0;
  });
}

/** Fraction of samples whose last blocks carry an ADPCM end flag when the VB starts at `base`. */
export function vbFit(
  d: Uint8Array,
  base: number,
  h: {vagOffsets: number[]; vagSizes: number[]},
): number {
  let total = 0;
  let good = 0;
  for (let i = 1; i < h.vagSizes.length; i++) {
    const size = h.vagSizes[i];
    if (size < 32) continue;
    const end = base + h.vagOffsets[i] + size;
    if (end > d.length) break;
    total++;
    if ((d[end - 15] | d[end - 31]) & 1) good++;
  }
  return total ? good / total : 0;
}

export function parseVh(d: Uint8Array, o = 0): VabHeader | null {
  if (o + 32 > d.length || u32(d, o) !== VAB_MAGIC) return null;
  const ps = u16(d, o + 18);
  const ts = u16(d, o + 20);
  const vs = u16(d, o + 22);
  if (ps < 1 || ps > 128 || vs < 1 || vs > 255 || ts > ps * 16) return null;
  const headerSize = vhSize(ps);
  if (o + headerSize > d.length) return null;
  const progBase = o + 32;
  const toneBase = progBase + 2048;
  const vagBase = toneBase + ps * 512;
  const progs: RawProg[] = [];
  for (let i = 0; i < 128; i++) {
    const p = progBase + i * 16;
    progs.push({tones: d[p], mvol: d[p + 1], prior: d[p + 2], mode: d[p + 3], mpan: d[p + 4]});
  }
  const packed = layout(d, progs, toneBase, ps, vs, true);
  const direct = layout(d, progs, toneBase, ps, vs, false);
  const {programs} = direct.score > packed.score ? direct : packed;
  if (!programs.some(Boolean)) return null;
  const vagOffsets: number[] = [];
  const vagSizes: number[] = [];
  let acc = 0;
  for (let i = 0; i <= vs; i++) {
    const size = u16(d, vagBase + i * 2) * 8;
    vagOffsets.push(acc);
    vagSizes.push(size);
    acc += size;
  }
  if (acc === 0 || acc > 0x100000) return null;
  return {
    version: u32(d, o + 4),
    id: u32(d, o + 8),
    fsize: u32(d, o + 12),
    ps,
    ts,
    vs,
    mvol: d[o + 24],
    pan: d[o + 25],
    programs,
    vagOffsets,
    vagSizes,
    headerSize,
    bodySize: acc,
  };
}
