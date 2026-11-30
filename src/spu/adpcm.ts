// SPU-ADPCM: 16-byte blocks of 28 4-bit samples with a shift/filter header and loop flags.
const F0 = [0, 60, 115, 98, 122];
const F1 = [0, 0, -52, -55, -60];

export const FLAG_END = 1;
export const FLAG_REPEAT = 2;
export const FLAG_START = 4;

/**
 * Decodes one block into 28 samples. hist holds [previous, before-previous] and is updated. Returns
 * the flags.
 */
export function decodeBlock(
  src: Uint8Array,
  off: number,
  out: Int16Array,
  hist: Int32Array,
): number {
  if (off < 0 || off + 16 > src.length) {
    out.fill(0);
    hist[0] = hist[1] = 0;
    return FLAG_END;
  }
  const hdr = src[off];
  let shift = hdr & 0x0f;
  if (shift > 12) shift = 9;
  const filter = Math.min((hdr >> 4) & 7, 4);
  const f0 = F0[filter];
  const f1 = F1[filter];
  let s1 = hist[0];
  let s2 = hist[1];
  for (let i = 0; i < 28; i++) {
    const b = src[off + 2 + (i >> 1)];
    const nib = i & 1 ? b >> 4 : b & 0x0f;
    let s = (((nib << 28) >> 16) >> shift) + ((s1 * f0 + s2 * f1 + 32) >> 6);
    if (s > 32767) s = 32767;
    else if (s < -32768) s = -32768;
    out[i] = s;
    s2 = s1;
    s1 = s;
  }
  hist[0] = s1;
  hist[1] = s2;
  return src[off + 1];
}

/** A copy of a sample that plays once to its end: its loop no longer repeats. */
export function oneShot(d: Uint8Array): Uint8Array {
  const out = d.slice();
  for (let o = 1; o < out.length; o += 16) out[o] &= ~FLAG_REPEAT;
  return out;
}

export interface DecodedSample {
  pcm: Int16Array;
  loopStart: number; // sample index, -1 when the sample does not loop
  blocks: number;
}

/** Decodes a whole sample from start until a block with the end flag (or limit bytes). */
export function decodeSample(src: Uint8Array, start: number, limit = 0x80000): DecodedSample {
  const end = Math.min(src.length, start + limit);
  const chunks: Int16Array[] = [];
  const hist = new Int32Array(2);
  let loopStart = -1;
  let looped = false;
  let blocks = 0;
  for (let o = start; o + 16 <= end; o += 16) {
    const buf = new Int16Array(28);
    const flags = decodeBlock(src, o, buf, hist);
    if (flags & FLAG_START) loopStart = blocks * 28;
    chunks.push(buf);
    blocks++;
    if (flags & FLAG_END) {
      looped = (flags & FLAG_REPEAT) !== 0;
      break;
    }
  }
  const pcm = new Int16Array(blocks * 28);
  chunks.forEach((c, i) => pcm.set(c, i * 28));
  // A silent repeating tail block is the usual one-shot terminator, not a musical loop.
  if (looped && loopStart >= 0 && pcm.subarray(loopStart).every((v) => v === 0)) looped = false;
  return {pcm, loopStart: looped ? loopStart : -1, blocks};
}
