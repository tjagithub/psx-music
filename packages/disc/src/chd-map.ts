import {BitReader, crc16} from "./bits";

// CHD v5 hunk map, as MAME's chd.cpp writes it (BSD-3-Clause format, reimplemented).
export const Hunk = {
  Codec0: 0,
  Codec3: 3,
  None: 4,
  Self: 5,
  Parent: 6,
  RleSmall: 7,
  RleLarge: 8,
  Self0: 9,
  Self1: 10,
  ParentSelf: 11,
  Parent0: 12,
  Parent1: 13,
} as const;

export interface HunkMap {
  type: Uint8Array;
  length: Uint32Array;
  /** Byte offset in the file, or the source hunk for Self */
  offset: Float64Array;
  crc: Uint16Array;
}

function readLengths(br: BitReader, numCodes: number, maxBits: number): Uint8Array {
  const lens = new Uint8Array(numCodes);
  const nb = maxBits >= 16 ? 5 : maxBits >= 8 ? 4 : 3;
  for (let cur = 0; cur < numCodes;) {
    const v = br.read(nb);
    if (v !== 1) {
      lens[cur++] = v;
      continue;
    }
    const w = br.read(nb);
    if (w === 1) lens[cur++] = 1;
    else {
      let rep = br.read(nb) + 3;
      if (cur + rep > numCodes) throw new Error("CHD map: bad Huffman tree");
      while (rep--) lens[cur++] = w;
    }
  }
  return lens;
}

/** First canonical code of each length. */
function firstCodes(lens: Uint8Array): Uint32Array {
  const start = new Uint32Array(33);
  for (const l of lens) start[l]++;
  let cur = 0;
  for (let len = 32; len > 0; len--) {
    const next = (cur + start[len]) >>> 1;
    if (len !== 1 && next * 2 !== cur + start[len]) throw new Error("CHD map: bad Huffman lengths");
    start[len] = cur;
    cur = next;
  }
  return start;
}

/** MAME's Huffman: code lengths in an RLE tree, canonical codes with the longest first. */
function huffman(br: BitReader, numCodes: number, maxBits: number): () => number {
  const lens = readLengths(br, numCodes, maxBits);
  const start = firstCodes(lens);
  const lookup = new Uint16Array(1 << maxBits);
  for (let c = 0; c < numCodes; c++) {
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

const u48 = (d: Uint8Array, o: number): number =>
  (((d[o] << 8) | d[o + 1]) * 2 ** 32
    + ((d[o + 2] << 24) | (d[o + 3] << 16) | (d[o + 4] << 8) | d[o + 5]))
  >>> 0;

/** Expands the run-length coded hunk types. */
function readTypes(type: Uint8Array, next: () => number): void {
  let last = 0;
  for (let h = 0, rep = 0; h < type.length; h++) {
    if (rep > 0) {
      type[h] = last;
      rep--;
      continue;
    }
    const v = next();
    if (v === Hunk.RleSmall) rep = 2 + next();
    else if (v === Hunk.RleLarge) rep = 2 + 16 + (next() << 4) + next();
    else last = v;
    type[h] = last;
  }
}

/** What the per-hunk map entries are read with. */
interface Refs {
  br: BitReader;
  hunkBytes: number;
  unitBytes: number;
  lengthBits: number;
  selfBits: number;
  parentBits: number;
}

/** Running positions carried from one hunk to the next. */
interface Cursor {
  data: number;
  self: number;
  parent: number;
}

function placeData(m: HunkMap, h: number, r: Refs, at: Cursor): void {
  const len = m.type[h] === Hunk.None ? r.hunkBytes : r.br.read(r.lengthBits);
  m.offset[h] = at.data;
  m.length[h] = len;
  at.data += len;
  m.crc[h] = r.br.read(16);
}

/** A hunk that copies another: of this file (Self) or of the parent. */
function placeRef(m: HunkMap, h: number, r: Refs, at: Cursor): void {
  const t = m.type[h];
  if (t === Hunk.Self) m.offset[h] = at.self = r.br.read(r.selfBits);
  else if (t === Hunk.Parent) m.offset[h] = at.parent = r.br.read(r.parentBits);
  else if (t === Hunk.Self0 || t === Hunk.Self1) {
    if (t === Hunk.Self1) at.self++;
    m.type[h] = Hunk.Self;
    m.offset[h] = at.self;
  } else if (t === Hunk.ParentSelf) {
    m.type[h] = Hunk.Parent;
    m.offset[h] = at.parent = Math.floor((h * r.hunkBytes) / r.unitBytes);
  } else if (t === Hunk.Parent0 || t === Hunk.Parent1) {
    if (t === Hunk.Parent1) at.parent += r.hunkBytes / r.unitBytes;
    m.type[h] = Hunk.Parent;
    m.offset[h] = at.parent;
  } else throw new Error("CHD map: bad hunk type " + t);
}

/** Decodes a compressed map: `head` is its 16-byte header, `body` the bits after it. */
export function decodeMap(
  head: Uint8Array,
  body: Uint8Array,
  hunks: number,
  hunkBytes: number,
  unitBytes: number,
): HunkMap {
  const first = u48(head, 4);
  const mapCrc = (head[10] << 8) | head[11];
  const [lengthBits, selfBits, parentBits] = [head[12], head[13], head[14]];
  const br = new BitReader(body);
  const next = huffman(br, 16, 8);
  const m: HunkMap = {
    type: new Uint8Array(hunks),
    length: new Uint32Array(hunks),
    offset: new Float64Array(hunks),
    crc: new Uint16Array(hunks),
  };
  readTypes(m.type, next);
  const refs: Refs = {br, hunkBytes, unitBytes, lengthBits, selfBits, parentBits};
  const at: Cursor = {data: first, self: 0, parent: 0};
  for (let h = 0; h < hunks; h++) {
    const t = m.type[h];
    if (t <= Hunk.Codec3 || t === Hunk.None) placeData(m, h, refs, at);
    else placeRef(m, h, refs, at);
  }
  if (rawMapCrc(m) !== mapCrc) throw new Error("CHD map: checksum mismatch");
  return m;
}

/** CRC of the map in its 12-byte-per-hunk raw form, which the header checksum covers. */
function rawMapCrc(m: HunkMap): number {
  const n = m.type.length;
  const raw = new Uint8Array(n * 12);
  for (let h = 0; h < n; h++) {
    const o = h * 12;
    const len = m.length[h];
    const off = m.offset[h];
    const hi = Math.floor(off / 2 ** 32);
    const lo = off >>> 0;
    raw.set(
      [
        m.type[h],
        len >> 16,
        len >> 8,
        len,
        hi >> 8,
        hi,
        lo >>> 24,
        lo >> 16,
        lo >> 8,
        lo,
        m.crc[h] >> 8,
        m.crc[h],
      ],
      o,
    );
  }
  return crc16(raw);
}
