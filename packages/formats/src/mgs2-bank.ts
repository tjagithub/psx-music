// Metal Gear Solid 2 wave banks: MGS1's .sw layout, tuned for the SPU2, with the drums at the end of
// the Tanker's common bank (docs/konami-mgs2.md).
import {MGS2_TUNING, type MgsWaves, parseSw} from "./mgs-sound";
import {MGS2_DRUMS} from "./mgs2-track";

/** The entry a common bank's second table starts at: the first whose address goes down (0x17f4). */
function drumsFrom({first, entries}: MgsWaves): number {
  return first === 0 ? entries.findIndex((e, i) => i > 0 && e.offset < entries[i - 1].offset) : -1;
}

export function parseMgs2Sw(d: Uint8Array): MgsWaves | null {
  const waves = parseSw(d, MGS2_TUNING);
  const from = waves ? drumsFrom(waves) : -1;
  return waves && from > 0 ? {...waves, drums: {from, first: MGS2_DRUMS}} : waves;
}

/** The entry of an instrument number, or undefined if the bank lacks it. */
export function mgs2Entry({first, entries, drums}: MgsWaves, inst: number) {
  if (drums && inst >= drums.first) return entries[drums.from + inst - drums.first];
  return inst < first + (drums?.from ?? entries.length) ? entries[inst - first] : undefined;
}
