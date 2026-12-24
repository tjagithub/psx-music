// Metal Gear Solid stream clips (VOX.DAT voices, DEMO.DAT cutscenes) and codec call scripts
// (RADIO.DAT). Layouts: docs/konami-mgs.md.
import {u16, u16be, u32, u32be} from "@psx/disc/bytes";
import {type KanjiReader, kanjiReader, type MgsFont} from "./mgs-font";

export interface MgsClipHead {
  /** SPU-ADPCM bytes in the clip, both channels. */
  audioBytes: number;
  rate: number;
  channels: number;
  /** Subtitle lines from the clip's own subtitle chunk, in order. */
  lines: string[];
  /** The same lines with their start and length in seconds. */
  cues: SubCue[];
  /** The second subtitle chunk (type 6; English on Integral), when the clip has one. */
  alt: SubCue[];
}

export interface SubCue {
  at: number;
  dur: number;
  text: string;
}

/** Cue ticks a second: 24.6 in every clip, mono or stereo (fit to the audio, not from the code). */
const CUE_HZ = 24.6;

export interface RadioCall {
  /** Codec frequency times 100 (14085 is 140.85). */
  freq: number;
  /** VOX.DAT sector offsets of the voice clips, in script order, each once. */
  clips: number[];
  /** Clips of the first-call block (the intro, played until the contact is saved). */
  intro: number[];
}

const size24 = (d: Uint8Array, p: number): number => d[p + 1] | (d[p + 2] << 8) | (d[p + 3] << 16);

/**
 * A two-byte character: 81/C1 hiragana, 82/C2 katakana, C0 ASCII, D0 marks (PUNCT); kanji (font
 * slots) show as 〓.
 */
function wide(c: number, n: number, kanji?: KanjiReader): string {
  return plainWide(c, n) ?? kanji?.(c, n) ?? "〓";
}

/** The characters that need no font; slot 169 (90 01) is a blank glyph, a space. */
function plainWide(c: number, n: number): string | undefined {
  const base = BASE[c];
  if (base !== undefined) return String.fromCharCode(base + n);
  if (c === 0x80) return n === 0x7c ? " " : n >= 0x20 && n < 0x7f ? String.fromCharCode(n) : "";
  if (c === 0x90 && n === 1) return " ";
  return (c === 0xd0 || c === 0xb0 || c === 0x90) && n > 1 ? PUNCT[n] : undefined;
}

/** Leads whose second byte is an offset: hiragana, katakana, ASCII. */
const BASE: Record<number, number> = {
  0x81: 0x3040,
  0xc1: 0x3040,
  0x82: 0x30a0,
  0xc2: 0x30a0,
  0xc0: 0,
};

/**
 * B0/D0/90 nn is shared page slot 168 + nn, read off the font: marks and brackets (B0 opens, D0
 * closes).
 */
const PUNCT = [..."　・、。，々ー〜‥（）「」『』￥％＆［］《》／…×＜＞○◆□△"];

/** A piece of subtitle text: plain, or a word with its reading (furigana). */
export type TextPart = string | {base: string; reading: string};

/** Splits "{word、reading}" terms out of subtitle text; a term with no reading is plain text. */
export function termParts(text: string): TextPart[] {
  const parts: TextPart[] = [];
  for (const [i, piece] of text.split(/\{([^{}]*)\}/).entries()) {
    const [base, ...rest] = piece.split("、");
    const clean = (s: string) => s.replaceAll(/[{}]/g, "");
    if (i % 2 && rest.length > 0) parts.push({base: clean(base), reading: clean(rest.join("、"))});
    else if (clean(piece)) parts.push(clean(piece));
  }
  return parts;
}

/** Subtitle text for names and tooltips: word（reading）. */
export const plainText = (text: string): string =>
  termParts(text)
    .map((p) => (typeof p === "string" ? p : p.base + "（" + p.reading + "）"))
    .join("")
    .replaceAll(/\s+/g, " ")
    .trim();

/** 80 23 is "#": with a capital it is a command (#N breaks the line, #T{x} is a reading). */
function textCommand(d: Uint8Array, i: number): {len: number; space: boolean} {
  const cmd = d[i + 2] === 0x80 ? d[i + 3] : 0;
  return {len: cmd >= 0x41 && cmd <= 0x5a ? 3 : 1, space: cmd === 0x4e};
}

/** Subtitle text: CR and 0x80 0x7C break a line; bytes from 0x80 lead a two-byte character. */
export function subtitleText(d: Uint8Array, from: number, to: number, kanji?: KanjiReader): string {
  let s = "";
  for (let i = from; i < to && d[i]; i++) {
    if (d[i] === 0x80 && d[i + 1] === 0x23) {
      const skip = textCommand(d, i);
      if (skip.space) s += " ";
      i += skip.len;
    } else if (d[i] >= 0x80) {
      s += wide(d[i], d[i + 1], kanji);
      i++;
    } else s += d[i] < 0x20 ? " " : String.fromCharCode(d[i]);
  }
  return s.replaceAll(/\s+/g, " ").trim();
}

/** Lines of a type 3 chunk at p: entries of [next][start][duration][0] then the text; next 0 ends. */
function subtitleLines(d: Uint8Array, p: number, size: number, font?: MgsFont): SubCue[] {
  const end = p + size;
  // the clip's own glyphs start at the font offset and run to the chunk end
  const at = p + 4 + u32(d, p + 16);
  const kanji = font && kanjiReader(font, at < end ? d.subarray(at, end) : undefined);
  const lines: SubCue[] = [];
  for (let e = p + 4 + u16(d, p + 14); e + 16 < end;) {
    const n = u32(d, e);
    if (n && (n < 17 || n & 3 || e + n > end)) break;
    const t = subtitleText(d, e + 16, n ? e + n : end, kanji);
    if (t) lines.push({at: u32(d, e + 4) / CUE_HZ, dur: u32(d, e + 8) / CUE_HZ, text: t});
    if (!n) break;
    e += n;
  }
  return lines;
}

function audioHead(d: Uint8Array, p: number): MgsClipHead | null {
  const pitch = u16be(d, p + 10);
  const channels = d[p + 12];
  if (!pitch || channels < 1 || channels > 2) return null;
  const rate = Math.round((44100 * pitch) / 4096);
  return {audioBytes: u32be(d, p + 4), rate, channels, lines: [], cues: [], alt: []};
}

/** Chunk 3 holds the clip's subtitles, chunk 6 a second track. */
function addSubtitles(head: MgsClipHead, d: Uint8Array, p: number, size: number, font?: MgsFont) {
  const t = d[p];
  if (t !== 3 && t !== 6) return;
  const cues = subtitleLines(d, p, size, font);
  if (t === 6) return void head.alt.push(...cues);
  head.cues.push(...cues);
  head.lines.push(...cues.map((c) => c.text));
}

/** Reads the chunks before a clip's first audio chunk. Null unless d (user data) starts a clip. */
export function parseClipHead(d: Uint8Array, font?: MgsFont): MgsClipHead | null {
  if (d.length < 32 || d[0] !== 0x10 || size24(d, 0) !== 8) return null;
  let head: MgsClipHead | null = null;
  for (let p = 0; p + 4 <= d.length;) {
    const t = d[p];
    const size = size24(d, p);
    if (size < 4 || t === 1 || t === 0xf0 || p + size > d.length) break;
    if (t === 2 && size === 0x14) {
      head = audioHead(d, p);
      if (!head) return null;
    } else if (head) addSubtitles(head, d, p, size, font);
    p += size;
  }
  return head;
}

/** Seconds of audio a clip header announces. */
export const clipSeconds = (h: MgsClipHead): number =>
  ((h.audioBytes / h.channels / 16) * 28) / h.rate;

interface Saved {
  at: number;
  freq: number;
  name: string;
}

/** Contacts a script range saves to the codec memory: [0xFF][4][length][freq u16][name, NUL]. */
export function savedIn(d: Uint8Array, from: number, to: number): Saved[] {
  const out: Saved[] = [];
  for (let q = from; q + 7 < to; q++) {
    const len = u16be(d, q + 2);
    if (d[q] !== 0xff || d[q + 1] !== 4 || len < 5 || len > 24) continue;
    const name = subtitleText(d, q + 6, q + 2 + len);
    if (/^[A-Z][A-Z .]+$/.test(name)) out.push({at: q, freq: u16be(d, q + 4), name});
  }
  return out;
}

/** Adds the clips that the type 2 commands lying wholly in [from, to) play. */
function addClips(d: Uint8Array, from: number, to: number, into: Set<number>): void {
  for (let q = from; q + 8 <= to; q++)
    if (d[q] === 0xff && d[q + 1] === 2) into.add(u32be(d, q + 4));
}

/** Clips of each type 0x10 block before the point where it saves this call's contact. */
function introClips(d: Uint8Array, from: number, end: number, freq: number): Set<number> {
  const intro = new Set<number>();
  for (let q = from; q + 4 <= end;) {
    if (d[q] !== 0xff) {
      q++;
      continue;
    }
    const to = Math.min(end, q + 2 + u16be(d, q + 2));
    const save = d[q + 1] === 0x10 ? savedIn(d, q, to).find((s) => s.freq === freq) : undefined;
    if (save) addClips(d, q, save.at, intro);
    q = to;
  }
  return intro;
}

/** Codec calls: [freq u16][4][0x80][length u16], then commands [0xFF][type][length u16]. */
// Type 2 plays the VOX.DAT clip at the u32 after its length.
export function parseRadio(d: Uint8Array): RadioCall[] {
  const calls: RadioCall[] = [];
  for (let p = 0; p + 12 < d.length;) {
    const freq = u16be(d, p);
    if (freq < 14000 || freq > 14299 || d[p + 8] !== 0x80 || d[p + 11] !== 0xff) {
      p++;
      continue;
    }
    const end = Math.min(d.length, p + 9 + u16be(d, p + 9));
    const clips = new Set<number>();
    addClips(d, p + 9, end, clips);
    const intro = introClips(d, p + 11, end, freq);
    calls.push({freq, clips: [...clips], intro: [...intro]});
    p = end;
  }
  return calls;
}
