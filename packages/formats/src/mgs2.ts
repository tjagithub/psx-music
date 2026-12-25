// Metal Gear Solid 2 (PS2) stream clips: VOX.DAT, DEMO.DAT, MOVIE.DAT. Layout: docs/konami-mgs2.md.
import {u16be, u32, u32be} from "@psx/disc/bytes";
import type {SubCue} from "./mgs";

/** Chunk times and subtitle times count this many ticks a second. */
const TICKS = 300;
export const MARK = 0x10;
export const AUDIO = 1;
export const END = 0xf0;
export const HEADER = 16;
const MAX_CHUNK = 4 << 20;
/** Bytes of one channel before the other's in stereo audio. */
const INTERLEAVE = 0x800;

/** Subtitle languages by the high half of the chunk type. */
export const LANGUAGES = ["English", "French", "German", "Italian", "Spanish"] as const;
export type Language = (typeof LANGUAGES)[number];

/** The chunk at p, as [type u32][size u32, header included][time u32][0 u32]; null if it isn't one. */
export function chunkAt(d: Uint8Array, p: number): {type: number; size: number} | null {
  if (p + HEADER > d.length) return null;
  const size = u32(d, p + 4);
  return size < HEADER || size > MAX_CHUNK || size % 16 ? null : {type: u32(d, p), size};
}

export interface Mgs2Audio {
  audioBytes: number;
  rate: number;
  channels: number;
  /** 0 is SPU-ADPCM, 1 is 8-bit DPCM (most cutscenes). */
  codec: number;
}

export const DPCM = 1;

/** The audio header, a clip's first type 1 chunk. */
export function audioHead(d: Uint8Array, p: number): Mgs2Audio | null {
  if (u32(d, p) !== AUDIO || u32(d, p + 4) !== 0x20 || u16be(d, p + 20) !== 0x7f) return null;
  const channels = d[p + 24];
  const rate = u16be(d, p + 22);
  if (!rate || channels < 1 || channels > 2) return null;
  return {audioBytes: u32be(d, p + 16), rate, channels, codec: d[p + 26]};
}

/** The audio header of the clip that d starts with; null when d is not an MGS2 stream. */
export function firstHead(d: Uint8Array): Mgs2Audio | null {
  if (chunkAt(d, 0)?.type !== MARK) return null;
  for (let p = 0, c = chunkAt(d, 0); c; p += c.size, c = chunkAt(d, p))
    if (c.type === AUDIO) return p + c.size <= d.length ? audioHead(d, p) : null;
  return null;
}

/** The language of a subtitle chunk: types n0004 and n0006, n from 1. */
export function languageOf(type: number): Language | undefined {
  const track = type & 0xffff;
  return track === 4 || track === 6 ? LANGUAGES[(type >>> 16) - 1] : undefined;
}

/** 1F nn is an accented letter; read from words in all five languages, gaps are codes never used. */
const ACCENTS: Record<number, string> = {
  0x01: "Ä",
  0x03: "Ç",
  0x04: "É",
  0x06: "Ö",
  0x07: "Ü",
  0x08: "á",
  0x09: "à",
  0x0a: "â",
  0x0b: "ä",
  0x0e: "ç",
  0x0f: "é",
  0x10: "è",
  0x11: "ê",
  0x13: "í",
  0x14: "ì",
  0x15: "î",
  0x17: "ñ",
  0x18: "ó",
  0x19: "ò",
  0x1a: "ô",
  0x1b: "ö",
  0x1d: "ú",
  0x1e: "ù",
  0x1f: "û",
  0x20: "ü",
  0x28: "ß",
  0x41: "¿",
  0x42: "¡",
  0x50: "œ",
  0x6a: "È",
  0x6b: "Í",
};

/** NUL-terminated text: 80 7C breaks a line; other pairs from 80 are marks left out here. */
export function mgs2Text(d: Uint8Array, from: number, to: number): string {
  let s = "";
  for (let i = from; i < to && d[i]; i++) {
    if (d[i] === 0x1f) s += ACCENTS[d[++i]] ?? "〓";
    else if (d[i] >= 0x80) s += d[++i] === 0x7c ? " " : "";
    else s += d[i] < 0x20 ? " " : String.fromCharCode(d[i]);
  }
  return s.replaceAll(/\s+/g, " ").trim();
}

/**
 * Lines of a subtitle chunk: [start u32][end u32][speaker][size u32], text (may be empty); lip data
 * follows.
 */
export function mgs2Lines(d: Uint8Array, p: number, size: number): SubCue[] {
  const out: SubCue[] = [];
  const end = Math.min(p + size, p + 20 + u32(d, p + 16));
  for (let e = p + 20; e + 16 <= end;) {
    const n = u32(d, e + 12);
    if (n <= 16 || e + n > end) break;
    const text = mgs2Text(d, e + 16, e + n);
    const at = u32(d, e) / TICKS;
    out.push({at, dur: u32(d, e + 4) / TICKS - at, text});
    e += n;
  }
  return out;
}

/** What a DPCM byte adds: sign in bit 7, mantissa in bits 6-3, and 7 minus the exponent in bits 2-0. */
const STEPS = Int16Array.from({length: 256}, (_, b) => {
  const exp = 7 - (b & 7);
  const mantissa = (b >> 3) & 15;
  const step = exp ? (mantissa + 16) << (exp - 1) : mantissa;
  return b & 128 ? -step : step;
});

/** 16-bit stereo samples of DPCM audio: a byte per channel in turn, summing to 12-bit samples. */
export function decodeDpcm(channels: number, parts: Uint8Array[]): Int16Array<ArrayBuffer> {
  const frames = Math.floor(parts.reduce((n, u) => n + u.length, 0) / channels);
  const out = new Int16Array(frames * 2);
  const level = [0, 0];
  let i = 0;
  for (const u of parts)
    for (const b of u) {
      const ch = i % channels;
      const frame = (i++ - ch) / channels;
      if (frame >= frames) break;
      level[ch] = Math.max(-2048, Math.min(2047, level[ch] + STEPS[b]));
      out[frame * 2 + ch] = level[ch] * 16;
      if (channels === 1) out[frame * 2 + 1] = level[ch] * 16;
    }
  return out;
}

/** A stereo chunk's audio as its left half then its right half, the order MGS1 stores. */
export function splitStereo(d: Uint8Array): Uint8Array {
  const half = d.length >> 1;
  const out = new Uint8Array(half * 2);
  for (let from = 0, to = 0; to < half; from += INTERLEAVE * 2, to += INTERLEAVE) {
    // a short last pair splits evenly
    const n = Math.min(INTERLEAVE, half - to);
    out.set(d.subarray(from, from + n), to);
    out.set(d.subarray(from + n, from + n * 2), half + to);
  }
  return out;
}
