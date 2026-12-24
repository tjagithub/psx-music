import {rebuildSector, SYNC, writeEdc} from "@psx/disc/cd-ecc";

/** An ECM file maps to the raw disc bytes: literal runs, and sectors with their EDC/ECC removed. */
const LITERAL = 0;
const MODE1 = 1;
const FORM1 = 2;
const RAW = 2352;
/** Bytes stored per record, and bytes it expands to (Mode 2 records are the 2336-byte body). */
const STORED = [1, 2051, 2052, 2328];
const OUT = [1, RAW, 2336, 2336];

export interface EcmIndex {
  /** Per record: file offset of its data, output offset, type, and count (bytes or sectors). */
  file: number[];
  out: number[];
  type: number[];
  count: number[];
  size: number;
}

const WINDOW = 1 << 20;

/** Walks the record headers once and notes where every run lands in the output. */
export async function indexEcm(b: Blob): Promise<EcmIndex> {
  const ix: EcmIndex = {file: [], out: [], type: [], count: [], size: 0};
  let base = 0;
  let buf = new Uint8Array(0);
  const ensure = async (p: number): Promise<void> => {
    if (p >= base && (p + 8 <= base + buf.length || base + buf.length >= b.size)) return;
    base = p;
    buf = new Uint8Array(await b.slice(p, p + WINDOW).arrayBuffer());
    if (buf.length === 0) throw new Error("ECM: truncated file");
  };
  let p = 4;
  let out = 0;
  for (;;) {
    await ensure(p);
    let c = buf[p++ - base];
    const type = c & 3;
    let num = (c >> 2) & 31;
    for (let bits = 5; c & 0x80; bits += 7) {
      c = buf[p++ - base];
      num += (c & 0x7f) * 2 ** bits;
    }
    if (num >= 0xffffffff) break;
    num++;
    if (p + num * STORED[type] > b.size) throw new Error("ECM: record past the end of the file");
    ix.file.push(p);
    ix.out.push(out);
    ix.type.push(type);
    ix.count.push(num);
    out += num * OUT[type];
    p += num * STORED[type];
  }
  ix.size = out;
  return ix;
}

/** Builds the full 2352-byte sector, or the 2336-byte Mode 2 body, from its stored bytes. */
function expand(type: number, st: Uint8Array, o: number, out: Uint8Array, at: number): void {
  const s = new Uint8Array(RAW);
  s.set(SYNC);
  if (type === MODE1) {
    s.set(st.subarray(o, o + 3), 12);
    s[15] = 1;
    s.set(st.subarray(o + 3, o + 2051), 16);
    writeEdc(s, 0, 0x810, 0x810);
    rebuildSector(s, 0);
    out.set(s, at);
    return;
  }
  s[15] = 2;
  s.set(st.subarray(o, o + 4), 16);
  s.set(st.subarray(o, o + 4), 20);
  s.set(st.subarray(o + 4, o + STORED[type]), 24);
  if (type === FORM1) {
    writeEdc(s, 16, 0x808, 0x818);
    rebuildSector(s, 0);
  } else writeEdc(s, 16, 0x91c, 0x92c);
  out.set(s.subarray(16), at);
}

/** Reads len bytes of the decoded disc at off. */
export async function readEcm(
  b: Blob,
  ix: EcmIndex,
  off: number,
  len: number,
): Promise<Uint8Array> {
  const end = Math.min(ix.size, off + len);
  const res = new Uint8Array(Math.max(0, end - off));
  if (res.length === 0) return res;
  let lo = 0;
  let hi = ix.out.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ix.out[mid] <= off) lo = mid;
    else hi = mid - 1;
  }
  let last = lo;
  while (last + 1 < ix.out.length && ix.out[last + 1] < end) last++;
  /** The units of record r that the read touches. */
  const span = (r: number): [number, number] => {
    const unit = OUT[ix.type[r]];
    const from = Math.max(0, Math.floor((off - ix.out[r]) / unit));
    return [from, Math.min(ix.count[r], Math.ceil((end - ix.out[r]) / unit))];
  };
  // One record can be a whole track, so only the units in reach are read.
  const f0 = ix.file[lo] + span(lo)[0] * STORED[ix.type[lo]];
  const f1 = ix.file[last] + span(last)[1] * STORED[ix.type[last]];
  const st = new Uint8Array(await b.slice(f0, f1).arrayBuffer());
  for (let r = lo; r <= last; r++) {
    const t = ix.type[r];
    const [first, stop] = span(r);
    const from = ix.file[r] - f0;
    if (t === LITERAL) {
      res.set(st.subarray(from + first, from + stop), ix.out[r] + first - off);
      continue;
    }
    const one = new Uint8Array(OUT[t]);
    for (let s = first; s < stop; s++) {
      expand(t, st, from + s * STORED[t], one, 0);
      const at = ix.out[r] + s * OUT[t] - off;
      res.set(one.subarray(Math.max(0, -at), end - off - at), Math.max(0, at));
    }
  }
  return res;
}
