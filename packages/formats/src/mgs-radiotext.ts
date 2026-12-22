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

/** Subtitle lines of every call. Commands: [0xFF][type][length u16], type 1 is a line. */
export function radioTexts(d: Uint8Array, font: MgsFont): RadioText[] {
  const shared = kanjiReader(font);
  return calls(d).map(({p, end, glyphs}) => {
    const kanji = (lead: number, n: number) => {
      if (lead < 0x96 || lead > 0x9b) return shared(lead, n);
      const at = ((lead - 0x96) * 256 + n - 1) * GLYPH_BYTES;
      return at + GLYPH_BYTES <= glyphs.length ? font.names.get(glyphKey(glyphs, at)) : undefined;
    };
    const out: RadioText = {freq: u16(d, p), voiced: false, lines: []};
    for (let q = p + 11; q + 4 < end;) {
      if (d[q] !== 0xff) {
        q++;
        continue;
      }
      const type = d[q + 1];
      const to = q + 2 + u16(d, q + 2);
      if (type === 2) out.voiced = true;
      if (type === 1)
        out.lines.push({speaker: u16(d, q + 4), text: subtitleText(d, q + 10, to, kanji)});
      // a line or a name ends at its length; other commands may hold more commands
      q = type === 1 || type === 4 ? to : q + 4;
    }
    return out;
  });
}
