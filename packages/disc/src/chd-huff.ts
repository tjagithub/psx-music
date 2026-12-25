import {BitReader} from "./bits";

/** First canonical code of each length. */
function firstCodes(lens: Uint8Array): Uint32Array {
  const start = new Uint32Array(33);
  for (const l of lens) start[l]++;
  let cur = 0;
  for (let len = 32; len > 0; len--) {
    const next = (cur + start[len]) >>> 1;
    if (len !== 1 && next * 2 !== cur + start[len])
      throw new Error("CHD map or block: bad Huffman lengths");
    start[len] = cur;
    cur = next;
  }
  return start;
}

/** Reads MAME's canonical codes, the longest first, given the length of each. */
export function codeReader(br: BitReader, lens: Uint8Array, maxBits: number): () => number {
  const start = firstCodes(lens);
  const lookup = new Uint16Array(1 << maxBits);
  for (let c = 0; c < lens.length; c++) {
    const l = lens[c];
    if (!l) continue;
    const shift = maxBits - l;
    lookup.fill((c << 5) | l, start[l] << shift, (start[l] + 1) << shift);
    start[l]++;
  }
  return () => {
    const v = lookup[br.peek(maxBits)];
    br.pos += v & 31;
    return v >> 5;
  };
}

/** Lengths of the 24 codes that the byte codes' own lengths are written in. */
function smallLengths(br: BitReader): Uint8Array {
  const lens = new Uint8Array(24);
  lens[0] = br.read(3);
  // 7 ends the list
  for (let i = br.read(3) + 1; i < lens.length; i++) {
    const n = br.read(3);
    if (n === 7) break;
    lens[i] = n;
  }
  return lens;
}

/** Decodes a "huff" hunk: the lengths of 256 byte codes, then the bytes. */
export function huffDecode(src: Uint8Array, out: Uint8Array): void {
  const br = new BitReader(src);
  const small = codeReader(br, smallLengths(br), 6);
  const lens = new Uint8Array(256);
  let last = 0;
  for (let c = 0; c < lens.length;) {
    const v = small();
    if (v) {
      lens[c++] = last = v - 1;
      continue;
    }
    let n = br.read(3) + 2;
    if (n === 9) n += br.read(8);
    lens.fill(last, c, c + n);
    c += n;
  }
  if (lens.some((l) => l > 16)) throw new Error("CHD map or block: bad Huffman lengths");
  const next = codeReader(br, lens, 16);
  for (let i = 0; i < out.length; i++) out[i] = next();
}
