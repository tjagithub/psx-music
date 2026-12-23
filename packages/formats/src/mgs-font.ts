// MGS subtitle kanji are 12x12 2-bit glyphs (36 bytes) in font pages; see docs/konami-mgs.md.
export const GLYPH_BYTES = 36;

/** Glyph bitmap (hex) to character. The table is not shipped: the app loads it if present. */
export type GlyphNames = ReadonlyMap<string, string>;

/** The shared font.res page and the names; per-clip glyphs come with each subtitle chunk. */
export interface MgsFont {
  names: GlyphNames;
  /** Glyph 0 of font.res page 0. */
  shared?: Uint8Array;
}

/** First kanji slot of the shared page: a 90 nn code is glyph nn + 168. */
const SHARED_BASE = 168;

export const glyphKey = (d: Uint8Array, at: number): string => {
  let s = "";
  for (let i = at; i < at + GLYPH_BYTES; i++) s += d[i].toString(16).padStart(2, "0");
  return s;
};

/** The character of a two-byte code that leads into a font page, or undefined. */
export type KanjiReader = (lead: number, n: number) => string | undefined;

/**
 * Reads 90 nn to 95 nn, and B0/D0 nn (page 0), from the shared page; 9C nn from a clip's own glyph
 * block.
 */
export function kanjiReader(font: MgsFont, local?: Uint8Array): KanjiReader {
  const find = (page: Uint8Array | undefined, i: number) =>
    page && i >= 0 && (i + 1) * GLYPH_BYTES <= page.length
      ? font.names.get(glyphKey(page, i * GLYPH_BYTES))
      : undefined;
  return (lead, n) => {
    // leads 90..95 run on from one another, 255 slots each
    if (lead >= 0x90 && lead <= 0x95)
      return find(font.shared, (lead - 0x90) * 255 + n + SHARED_BASE);
    if (lead === 0xb0 || lead === 0xd0) return find(font.shared, n + SHARED_BASE);
    if (lead === 0x9c) return find(local, n - 1);
    return undefined;
  };
}

/** Reads a names table from a JSON object of bitmap to character. */
export const namesFromJson = (o: Record<string, string>): GlyphNames => new Map(Object.entries(o));
