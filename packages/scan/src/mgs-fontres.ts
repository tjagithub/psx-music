import type {IsoFile} from "@psx/disc/iso9660";
import {type GlyphNames, type MgsFont} from "@psx/formats/mgs-font";

/** Font.res starts with 0x188 and a glyph offset (u32 big-endian): 0x902, or 0x8ff on SLPM-86111. */
const HEAD = [0, 0, 1, 0x88, 0, 0];
const ZEN = 0x902;
/** Glyphs of the shared page that subtitles can name: slots up to 168 + 6 * 255. */
const SPAN = 1700 * 36;
const STEP = 1024;

const isHeader = (d: Uint8Array, i: number): boolean =>
  HEAD.every((b, k) => d[i + k] === b) && d[i + 6] >= 8 && d[i + 6] <= 9;
const glyphOffset = (d: Uint8Array, i: number): number => (d[i + 6] << 8) | d[i + 7];

/** The shared glyph page: the first font.res in STAGE.DIR, read by lba and sector count. */
export async function findFont(
  files: IsoFile[],
  read: (lba: number, n: number) => Promise<Uint8Array>,
  names: GlyphNames,
): Promise<MgsFont | undefined> {
  const dir = files.find((f) => /(^|\/)STAGE\.DIR$/i.test(f.path));
  if (!dir) return undefined;
  const sectors = Math.ceil(dir.size / 2048);
  for (let s = 0; s < sectors; s += STEP) {
    // optilint-disable-next-line await-in-loop -- stops at the first copy, near the start
    const d = await read(dir.lba + s, Math.min(STEP + 32, sectors - s));
    for (let i = 0; i + 8 <= d.length - ZEN - SPAN; i++)
      if (isHeader(d, i)) {
        const at = i + glyphOffset(d, i);
        return {names, shared: d.slice(at, at + SPAN)};
      }
  }
  return undefined;
}
