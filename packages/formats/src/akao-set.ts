// Square AKAO sample sets, PlayStation versions 1 (FF7) and 2 (Parasite Eve), and the bank they make once loaded.
// Ported from VGMTrans (zlib license, (c) The VGMTrans Team), src/main/formats/Akao.
import {ascii, u16, u32} from "@psx/disc/bytes";
import {adsrRegs, makeTone, type Program, sampleSpans} from "./vab";

const SPU_RAM = 0x80000;

/** One articulation: a sample in SPU RAM with its pitch and envelope. */
export interface AkaoArt {
  start: number;
  loop: number;
  center: number;
  shift: number;
  adsr1: number;
  adsr2: number;
}

/** A sample set: articulations first..first+arts.length-1, samples loaded at SPU address dest. */
export interface AkaoSet {
  dest: number;
  first: number;
  arts: (AkaoArt | null)[];
  samples: Uint8Array;
  /** Last articulation with a sample of its own. */
  top: number;
}

/**
 * One 0x40-byte articulation: sample and loop addresses, envelope, pitch; null when it points
 * outside the samples.
 */
function parseArt(d: Uint8Array, e: number, dest: number, size: number): AkaoArt | null {
  const start = u32(d, e);
  const pitch = u32(d, e + 0x10);
  if (start < dest || start >= dest + size || u32(d, e + 4) < start || !pitch) return null;
  // Pitch 0x1000 plays the sample at 44.1 kHz on key 72.
  const semis = 72 - 12 * Math.log2(pitch / 4096);
  const center = Math.ceil(semis);
  const sm = d[e + 14];
  const [adsr1, adsr2] = adsrRegs(
    (d[e + 13] & 4) >> 2,
    d[e + 8],
    d[e + 9],
    d[e + 10],
    (sm & 4) >> 2,
    (sm & 2) >> 1,
    d[e + 11],
    (d[e + 15] & 4) >> 2,
    d[e + 12],
  );
  return {
    start,
    loop: u32(d, e + 4),
    center,
    shift: Math.round((center - semis) * 128),
    adsr1,
    adsr2,
  };
}

/** Entries in use: the rest of a table is filled with copies of its last one. */
function usedArts(d: Uint8Array, at: number, n: number): number {
  const copy = (i: number): boolean => {
    const e = at + i * 0x40;
    for (let k = 0; k < 0x40; k++) if (d[e + k] !== d[e + k - 0x40]) return false;
    return true;
  };
  while (n > 1 && copy(n - 1)) n--;
  return n;
}

function artTable(
  d: Uint8Array,
  at: number,
  n: number,
  dest: number,
  size: number,
  first: number,
): {arts: (AkaoArt | null)[]; top: number} {
  const arts: (AkaoArt | null)[] = [];
  let top = -1;
  const seen = new Set<number>();
  const used = usedArts(d, at, n);
  for (let i = 0; i < used; i++) {
    const a = parseArt(d, at + i * 0x40, dest, size);
    arts.push(a);
    if (!a) continue;
    if (!seen.has(a.start)) top = first + i;
    seen.add(a.start);
  }
  return {arts, top};
}

/**
 * Version 1 (FF7): SOUND/INSTR.ALL (SPU address, size, samples at 0x10) and its articulations,
 * INSTR.DAT; first numbers them.
 */
export function parseInstrSet(all: Uint8Array, dat: Uint8Array, first = 0): AkaoSet | null {
  const dest = u32(all, 0);
  const size = u32(all, 4);
  if (!dest || dest + size > SPU_RAM || 0x10 + size > all.length || dat.length < 0x40) return null;
  const {arts, top} = artTable(dat, 0, Math.min(0x100 - first, dat.length >> 6), dest, size, first);
  return top < 0 ? null : {dest, first, arts, samples: all.subarray(0x10, 0x10 + size), top};
}

export function parseAkaoSet(d: Uint8Array, o: number): AkaoSet | null {
  if (ascii(d, o, 4) !== "AKAO" || o + 0x80 > d.length || u16(d, o + 6) !== 0) return null;
  const dest = u32(d, o + 0x10);
  const size = u32(d, o + 0x14);
  const first = u32(d, o + 0x18);
  const end = u32(d, o + 0x1c) || 0x100;
  if (
    !dest
    || dest >= SPU_RAM
    || !size
    || dest + size > SPU_RAM
    || end <= first
    || end > 0x100
    || u32(d, o + 0x40) !== dest
  )
    return null;
  const body = o + 0x40 + (end - first) * 0x40;
  if (body >= d.length) return null;
  const {arts, top} = artTable(d, o + 0x40, end - first, dest, size, first);
  return {dest, first, arts, samples: d.subarray(body, Math.min(d.length, body + size)), top};
}

/**
 * Programs (one per articulation, vag = articulation + 1) and an SPU RAM image for sets loaded in
 * order.
 */
export function akaoBank(sets: AkaoSet[]): {
  programs: (Program | null)[];
  vagOffsets: number[];
  vagSizes: number[];
  vb: Uint8Array;
} {
  const vb = new Uint8Array(sets.reduce((m, s) => Math.max(m, s.dest + s.samples.length), 0));
  const arts: (AkaoArt | null)[] = Array.from({length: 256}, () => null);
  for (const s of sets) {
    vb.set(s.samples, s.dest);
    // a set loaded later overwrites the samples of earlier articulations in its range
    for (let i = 0; i < arts.length; i++)
      if (arts[i] && arts[i]!.start >= s.dest && arts[i]!.start < s.dest + s.samples.length)
        arts[i] = null;
    for (let i = 0; i < s.arts.length; i++) if (s.arts[i]) arts[s.first + i] = s.arts[i];
  }
  const starts = arts.map((a) => a?.start ?? vb.length);
  const programs = arts.map((a, i): Program | null => {
    if (!a) return null;
    const tone = makeTone({
      vag: i + 1,
      center: a.center,
      shift: a.shift,
      adsr1: a.adsr1,
      adsr2: a.adsr2,
      prog: i,
      pbmin: 12,
      pbmax: 12,
    });
    tone.loop = a.loop;
    return {index: i, mvol: 127, prior: 0, mode: 0, mpan: 64, tones: [tone]};
  });
  return {
    programs,
    vagOffsets: [0, ...starts],
    vagSizes: [0, ...sampleSpans(starts, vb.length)],
    vb,
  };
}
