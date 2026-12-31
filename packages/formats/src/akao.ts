// Square AKAO sequences, PlayStation versions 1 (FF7) and 2 (Parasite Eve), and the instruments they define.
// Ported from VGMTrans (zlib license, (c) The VGMTrans Team), src/main/formats/Akao.
import {DRUM_BASE, type Shared, SPLIT_BASE} from "./akao-ops";
import {AkaoTrack} from "./akao-track";
import {ascii, u16, u32} from "@psx/disc/bytes";
import {settleDepth} from "./reverb-depth";
import type {Sequence, SongRegion} from "./seq";
import {flatten} from "./tracks";

/**
 * Key-split instrument: 8-byte regions (art, low, high, AR, SR, SM, RR, volume) up to a byte >=
 * 0x80.
 */
function splitRegions(d: Uint8Array, o: number, end: number): SongRegion[] {
  const out: SongRegion[] = [];
  for (let e = o; e + 8 <= end && d[e] < 0x80; e += 8) {
    const prev = out.at(-1);
    const r: SongRegion = {
      prog: d[e],
      min: d[e + 1],
      max: d[e + 2],
      vol: d[e + 7] ? Math.min(127, d[e + 7]) : 127,
      pan: 64,
    };
    r.adsr = [d[e + 3], d[e + 4], d[e + 5], d[e + 6]];
    if (prev && r.min - prev.max > 1) r.min = prev.max + 1;
    if (!prev || r.max > prev.max) out.push(r);
  }
  if (out.length > 0) {
    out[0].min = 0;
    out.at(-1)!.max = 127;
  }
  return out;
}

/** Drum kit: one region (art, key, volume u16, pan, v2: reverb) per note of the drum octave. */
function drumRegions(d: Uint8Array, o: number, end: number, size: number): SongRegion[] {
  const out: SongRegion[] = [];
  for (let k = 0; k < 12 && o + k * size + size <= end; k++) {
    const e = o + k * size;
    if (!u32(d, e) && !d[e + 4] && (size < 6 || !d[e + 5])) continue;
    const note = 24 + k;
    out.push({
      prog: d[e],
      min: note,
      max: note,
      key: d[e + 1],
      vol: Math.min(127, Math.round(u16(d, e + 2) / 128)),
      pan: d[e + 4],
      reverb: size >= 6 && d[e + 5] !== 0,
    });
  }
  return out;
}

// The driver ticks 48 times per quarter note at raw tempo / 65536 of a timer clock (0x43D1 or 0x44E8 counts of 33.8688 MHz / 8).
const V1_TEMPO = (48 * 65536 * 0x43d1 * 1e6) / 4233600;
const V2_TEMPO = (48 * 65536 * 0x44e8 * 1e6) / 4233600;

/** A build time stamp in BCD (yy mm dd hh mm ss): absent from stray "AKAO" bytes in packed data. */
function stamped(d: Uint8Array, o: number): boolean {
  const n = Array.from(d.subarray(o, o + 6), (b) =>
    b >> 4 > 9 || (b & 15) > 9 ? -1 : (b >> 4) * 10 + (b & 15),
  );
  return (
    n[0] >= 0
    && n[1] >= 1
    && n[1] <= 12
    && n[2] >= 1
    && n[2] <= 31
    && n[3] >= 0
    && n[3] <= 23
    && n[4] >= 0
    && n[4] <= 59
    && n[5] >= 0
    && n[5] <= 59
  );
}

export interface AkaoSong {
  id: number;
  version: 1 | 2;
  seq: Sequence;
  /** Articulations the song plays, directly or through its own instruments. */
  arts: Set<number>;
  /** Events the parser stopped a track on. */
  unknown: string[];
}

/** Track offsets: one per mask bit, each relative to the end of its own table entry. */
function trackStarts(d: Uint8Array, table: number, mask: number): number[] {
  const starts: number[] = [];
  for (let i = 0; i < 24; i++)
    if (mask & (1 << i))
      starts.push(table + 2 + 2 * starts.length + u16(d, table + 2 * starts.length));
  return starts;
}

/** The key splits and drum kits the song refers to, when they lie inside it. */
function songInstruments(
  d: Uint8Array,
  o: number,
  end: number,
  sh: Shared,
): Record<number, SongRegion[]> {
  const instruments: Record<number, SongRegion[]> = {};
  for (const [at, k] of sh.splits)
    if (at >= o && at < end) instruments[SPLIT_BASE + k] = splitRegions(d, at, end);
  for (const [at, k] of sh.drums)
    if (at >= o && at < end) instruments[DRUM_BASE + k] = drumRegions(d, at, end, sh.v1 ? 5 : 6);
  return instruments;
}

/** Where the song ends and which tracks it has; null unless o starts a stamped song. */
function songHeader(d: Uint8Array, o: number): {end: number; mask: number} | null {
  if (ascii(d, o, 4) !== "AKAO") return null;
  const len = u16(d, o + 6);
  const end = o + 0x10 + len;
  const mask = u32(d, o + 0x10);
  if (len <= 0x10 || end > d.length || !mask || mask & ~0xffffff || !stamped(d, o + 10))
    return null;
  return {end, mask};
}

export function parseAkaoSeq(d: Uint8Array, o: number): AkaoSong | null {
  const header = songHeader(d, o);
  if (!header) return null;
  const {end, mask} = header;
  // Version 2 moved the track table from 0x14 to 0x20, leaving 0x1c zero.
  const v1 = u32(d, o + 0x1c) !== 0;
  const table = o + (v1 ? 0x14 : 0x20);
  const starts = trackStarts(d, table, mask);
  const first = table + 2 * starts.length;
  if (starts.some((s) => s < first || s >= end)) return null;
  const sh: Shared = {
    splits: new Map(),
    drums: new Map(),
    unknown: new Set(),
    depth: -1,
    arts: new Set(),
    v1,
    tempoUnit: v1 ? V1_TEMPO : V2_TEMPO,
  };
  const seq = flatten(() => starts.map((s) => new AkaoTrack(d, s, end, sh)), 0x30, 500000, end - o);
  const instruments = songInstruments(d, o, end, sh);
  for (const rs of Object.values(instruments)) for (const r of rs) sh.arts.add(r.prog);
  for (const a of sh.arts) if (a >= SPLIT_BASE) sh.arts.delete(a);
  seq.instruments = instruments;
  seq.gain = 0.6;
  seq.driverHz = 4233600 / (v1 ? 0x43d1 : 0x44e8);
  seq.reverb = {
    type: u16(d, o + 8),
    depth: settleDepth(seq.events) ?? (sh.depth >= 0 ? sh.depth : 0x4000),
  };
  return {id: u16(d, o + 4), version: v1 ? 1 : 2, seq, arts: sh.arts, unknown: [...sh.unknown]};
}
