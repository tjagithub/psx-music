import type {Source} from "./sources";

// Finds a VB anywhere in its file when it does not sit near its VH, by where each sample's end block falls.
const STEP = 4;
const MAX_FILE = 128 << 20;

/**
 * An ADPCM block whose flag byte ends a sample (1, or 3 for loop end) with a valid shift and
 * filter.
 */
const validHead = (b: number): boolean => (b & 15) <= 12 && b >> 4 <= 4;
export const isEndBlock = (d: Uint8Array, o: number): boolean =>
  (d[o + 1] === 1 || d[o + 1] === 3) && validHead(d[o]);

interface Vags {
  vagOffsets: number[];
  vagSizes: number[];
  bodySize: number;
}

/** Share of samples (32 bytes or more) whose last or second-last block at `base` is an end block. */
export function endFit(d: Uint8Array, base: number, h: Vags): number {
  let total = 0;
  let good = 0;
  for (let i = 1; i < h.vagSizes.length; i++) {
    if (h.vagSizes[i] < 32) continue;
    const end = base + h.vagOffsets[i] + h.vagSizes[i];
    if (end > d.length) break;
    total++;
    if (isEndBlock(d, end - 16) || isEndBlock(d, end - 32)) good++;
  }
  return total ? good / total : 0;
}

/** Where the VB at `base` really starts: a block later if samples begin with filler (00 07). */
export function vbStart(d: Uint8Array, base: number, h: Vags): number {
  let filler = 0;
  let total = 0;
  for (let i = 1; i < h.vagSizes.length; i++) {
    const o = base + h.vagOffsets[i];
    if (h.vagSizes[i] < 32 || o + 2 > d.length) continue;
    total++;
    if (d[o] === 0 && d[o + 1] === 7) filler++;
  }
  return filler * 2 > total ? base + 16 : base;
}

export class VbIndex {
  private constructor(
    readonly start: number,
    private size: number,
    private ends: Uint8Array,
    private valid: Uint8Array,
    private list: Int32Array,
  ) {}

  static async build(src: Source, start: number, size: number): Promise<VbIndex | null> {
    if (size > MAX_FILE || size < 64) return null;
    const d = await src.read(start, size);
    const ends = new Uint8Array(Math.ceil(d.length / STEP));
    const valid = new Uint8Array(Math.ceil(d.length / STEP / 8));
    const list: number[] = [];
    for (let o = 0; o + 16 <= d.length; o += STEP) {
      const i = o / STEP;
      if (validHead(d[o])) valid[i >> 3] |= 1 << (i & 7);
      if (!isEndBlock(d, o)) continue;
      ends[i] = 1;
      list.push(o);
    }
    return new VbIndex(start, d.length, ends, valid, Int32Array.from(list));
  }

  /**
   * True when nearly every 16-byte block from `base` has a valid ADPCM header, as real sample data
   * does.
   */
  private adpcm(base: number, size: number): boolean {
    let bad = 0;
    const blocks = size >> 4;
    for (let k = 0; k < blocks; k++) {
      const i = (base + k * 16) / STEP;
      if (!(this.valid[i >> 3] & (1 << (i & 7))) && ++bad > blocks / 100) return false;
    }
    return true;
  }

  private end(o: number): boolean {
    return o >= 0 && o % STEP === 0 && this.ends[o / STEP] === 1;
  }

  /** Share of the sample ends `rel` that fall on end blocks from `base`, giving up on a poor one. */
  private share(base: number, rel: number[]): number {
    let good = 0;
    for (let k = 0; k < rel.length; k++) {
      if (this.end(base + rel[k]) || this.end(base + rel[k] - 16)) good++;
      else if (k - good > rel.length / 10) break;
    }
    return good / rel.length;
  }

  /** The better of `best` and a VB at `base`: more matching samples, then nearer to `near`. */
  private better(
    best: {at: number; fit: number} | null,
    base: number,
    rel: number[],
    bodySize: number,
    near: number,
  ): {at: number; fit: number} | null {
    if (base < 0 || base + bodySize > this.size) return best;
    const fit = this.share(base, rel);
    if (fit < 0.9 || (best && fit < best.fit) || !this.adpcm(base, bodySize)) return best;
    const at = this.start + base;
    const wins =
      !best
      || fit > best.fit
      || (fit === best.fit && Math.abs(at - near) < Math.abs(best.at - near));
    return wins ? {at, fit} : best;
  }

  /** Best VB start in the file, as an offset into the source, with its share of matching samples. */
  find(h: Vags, near: number): {at: number; fit: number} | null {
    const rel: number[] = [];
    for (let i = 1; i < h.vagSizes.length; i++)
      if (h.vagSizes[i] >= 32) rel.push(h.vagOffsets[i] + h.vagSizes[i] - 16);
    if (rel.length < 3) return null;
    const anchor = Math.max(...rel);
    let best: {at: number; fit: number} | null = null;
    for (const e of this.list)
      for (const base of [e - anchor, e - anchor + 16])
        best = this.better(best, base, rel, h.bodySize, near);
    return best;
  }
}
