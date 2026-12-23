// Subtitle text of RADIO.DAT calls. Kanji 96 nn to 9B nn index the 36-byte glyphs that follow
// each call, up to the next call; layout in docs/konami-mgs.md.
import {GLYPH_BYTES, glyphKey, kanjiReader, type MgsFont} from "./mgs-font";
import {subtitleText} from "./mgs";

export interface RadioLine {
  /** Speaker id (2 bytes of the subtitle command). */
  speaker: number;
  text: string;
}

export interface RadioText {
  freq: number;
  /** Whether a command plays a VOX.DAT clip. */
  voiced: boolean;
  lines: RadioLine[];
}

const u16 = (d: Uint8Array, p: number): number => (d[p] << 8) | d[p + 1];

const isCall = (d: Uint8Array, p: number): boolean => {
  const f = u16(d, p);
  return f >= 14000 && f <= 14299 && d[p + 8] === 0x80 && d[p + 11] === 0xff;
};

/** Each call's start, end and the glyph block between its end and the next call, zero padding cut. */
function calls(d: Uint8Array) {
  const out: {p: number; end: number; glyphs: Uint8Array}[] = [];
  for (let p = 0; p + 12 < d.length; p++) {
    if (!isCall(d, p)) continue;
    const end = Math.min(d.length, p + 9 + u16(d, p + 9));
    let next = end;
    while (next + 12 < d.length && !isCall(d, next)) next++;
    let last = Math.min(next, d.length);
    while (last > end && !d[last - 1]) last--;
    const n = Math.ceil((last - end) / GLYPH_BYTES) * GLYPH_BYTES;
    out.push({p, end, glyphs: d.subarray(end, Math.min(end + n, d.length))});
    p = end - 1;
  }
  return out;
}

/** Commands of fixed size; 1 and 3-8 are [code][length u16] plus one byte. */
const FIXED: Record<number, number> = {
  0: 1,
  2: 7,
  0x10: 3,
  0x11: 1,
  0x12: 1,
  0x31: 3,
  0x40: 3,
  0x80: 3,
  0xff: 1,
};

/** Commands in d[from, end), as the mgs1-scripts walk reads them; stops at an unknown code. */
function* commands(d: Uint8Array, from: number, end: number) {
  let short = false;
  for (let q = from; q < end;) {
    const code = d[q];
    let size = FIXED[code];
    if (code === 0x30) size = short ? d[q + 1] + 1 : 8;
    else if (size === undefined && code >= 1 && code <= 8) size = u16(d, q + 1) + 1;
    if (!size) return;
    // a 0x30 after IF, ELSIF or a gcx command has a one-byte length
    short = code === 0x10 || code === 0x12 || code === 0x40;
    yield {code, at: q, size};
    q += size;
  }
}

/** Subtitle lines of every call: command 1 is a line, command 2 plays a voice clip. */
export function radioTexts(d: Uint8Array, font: MgsFont): RadioText[] {
  const shared = kanjiReader(font);
  return calls(d).map(({p, end, glyphs}) => {
    const kanji = (lead: number, n: number) => {
      if (lead < 0x96 || lead > 0x9b) return shared(lead, n);
      const at = ((lead - 0x96) * 255 + n - 1) * GLYPH_BYTES;
      return at + GLYPH_BYTES <= glyphs.length ? font.names.get(glyphKey(glyphs, at)) : undefined;
    };
    const out: RadioText = {freq: u16(d, p), voiced: false, lines: []};
    for (const {code, at, size} of commands(d, p + 8, end)) {
      if (code === 2) out.voiced = true;
      if (code === 1)
        out.lines.push({
          speaker: u16(d, at + 3),
          text: subtitleText(d, at + 9, at + size - 1, kanji),
        });
    }
    return out;
  });
}
