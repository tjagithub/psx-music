import {md5Short} from "@psx/formats/md5";
import type {GlyphNames} from "@psx/formats/mgs-font";
import table from "../../../data/konami/kcej/metal-gear-solid/glyphs/mgs-glyphs.json";

const byHash = new Map(Object.entries(table.glyphs));
const seen = new Map<string, string | undefined>();

/** The names of the table in data/, which is keyed by hash so that it holds no font data. */
export const glyphNames: GlyphNames = {
  get(key) {
    if (!seen.has(key)) {
      const bytes = Uint8Array.from({length: key.length / 2}, (_, i) =>
        parseInt(key.slice(i * 2, i * 2 + 2), 16),
      );
      seen.set(key, byHash.get(md5Short(bytes)));
    }
    return seen.get(key);
  },
};
