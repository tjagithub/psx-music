// Raw LZMA decoder (no header), written from the public-domain LZMA specification.
const PROB_INIT = 1024;
const MIN = -0x80000000;

/** Range decoder on int32 bit patterns; unsigned compares flip the sign bit. */
class RangeDecoder {
  range = -1;
  code = 0;
  pos = 1;
  constructor(private d: Uint8Array) {
    for (let i = 0; i < 4; i++) this.code = (this.code << 8) | this.next();
  }
  private next(): number {
    const b = this.pos < this.d.length ? this.d[this.pos] : 0;
    this.pos++;
    return b;
  }
  bit(p: Uint16Array, i: number): number {
    const prob = p[i];
    const bound = Math.imul(this.range >>> 11, prob);
    let b: number;
    if ((this.code ^ MIN) < (bound ^ MIN)) {
      this.range = bound;
      p[i] = prob + ((2048 - prob) >> 5);
      b = 0;
    } else {
      this.range = (this.range - bound) | 0;
      this.code = (this.code - bound) | 0;
      p[i] = prob - (prob >> 5);
      b = 1;
    }
    if (this.range >>> 24 === 0) {
      this.range <<= 8;
      this.code = (this.code << 8) | this.next();
    }
    return b;
  }
  direct(n: number): number {
    let r = 0;
    while (n-- > 0) {
      this.range = this.range >>> 1;
      let b = 0;
      if ((this.code ^ MIN) >= (this.range ^ MIN)) {
        this.code = (this.code - this.range) | 0;
        b = 1;
      }
      r = r * 2 + b;
      if (this.range >>> 24 === 0) {
        this.range <<= 8;
        this.code = (this.code << 8) | this.next();
      }
    }
    return r;
  }
  tree(p: Uint16Array, base: number, n: number): number {
    let m = 1;
    for (let i = 0; i < n; i++) m = (m << 1) + this.bit(p, base + m);
    return m - (1 << n);
  }
  reverse(p: Uint16Array, base: number, n: number): number {
    let m = 1;
    let s = 0;
    for (let i = 0; i < n; i++) {
      const b = this.bit(p, base + m);
      m = (m << 1) + b;
      s |= b << i;
    }
    return s;
  }
}

function lenDecoder(rc: RangeDecoder): (ps: number) => number {
  const p = new Uint16Array(2 + 128 + 128 + 256).fill(PROB_INIT);
  return (ps) => {
    if (rc.bit(p, 0) === 0) return rc.tree(p, 2 + ps * 8, 3);
    if (rc.bit(p, 1) === 0) return 8 + rc.tree(p, 130 + ps * 8, 3);
    return 16 + rc.tree(p, 258, 8);
  };
}

/** Fills `out` from a raw LZMA stream (lc/lp/pb as given, LZMA SDK defaults otherwise). */
export function lzmaDecode(src: Uint8Array, out: Uint8Array, lc = 3, lp = 0, pb = 2): void {
  const rc = new RangeDecoder(src);
  const mk = (n: number) => new Uint16Array(n).fill(PROB_INIT);
  const isMatch = mk(192);
  const isRep = mk(12);
  const isRepG0 = mk(12);
  const isRepG1 = mk(12);
  const isRepG2 = mk(12);
  const isRep0Long = mk(192);
  const lit = mk(0x300 << (lc + lp));
  const posSlot = mk(256);
  const posSpec = mk(115);
  const align = mk(16);
  const lenDec = lenDecoder(rc);
  const repLenDec = lenDecoder(rc);
  const pbMask = (1 << pb) - 1;
  const lpMask = (1 << lp) - 1;
  let state = 0;
  let rep0 = 0;
  let rep1 = 0;
  let rep2 = 0;
  let rep3 = 0;
  let pos = 0;
  const distance = (len: number): number => {
    const slot = rc.tree(posSlot, Math.min(len, 3) << 6, 6);
    if (slot < 4) return slot;
    const nd = (slot >> 1) - 1;
    let dist = (2 | (slot & 1)) * 2 ** nd;
    if (slot < 14) return dist + rc.reverse(posSpec, dist - slot, nd);
    dist += rc.direct(nd - 4) * 16;
    return dist + rc.reverse(align, 0, 4);
  };
  while (pos < out.length) {
    const ps = pos & pbMask;
    if (rc.bit(isMatch, (state << 4) + ps) === 0) {
      const prev = pos > 0 ? out[pos - 1] : 0;
      const base = 0x300 * (((pos & lpMask) << lc) + (prev >> (8 - lc)));
      let sym = 1;
      if (state >= 7) {
        let mb = out[pos - rep0 - 1];
        do {
          const m = (mb >> 7) & 1;
          mb <<= 1;
          const b = rc.bit(lit, base + ((1 + m) << 8) + sym);
          sym = (sym << 1) | b;
          if (m !== b) break;
        } while (sym < 0x100);
      }
      while (sym < 0x100) sym = (sym << 1) | rc.bit(lit, base + sym);
      out[pos++] = sym & 0xff;
      state = state < 4 ? 0 : state < 10 ? state - 3 : state - 6;
      continue;
    }
    let len: number;
    if (rc.bit(isRep, state)) {
      if (pos === 0) throw new Error("lzma: repeat before any data");
      if (rc.bit(isRepG0, state) === 0) {
        if (rc.bit(isRep0Long, (state << 4) + ps) === 0) {
          state = state < 7 ? 9 : 11;
          out[pos] = out[pos - rep0 - 1];
          pos++;
          continue;
        }
      } else {
        let dist: number;
        if (rc.bit(isRepG1, state) === 0) dist = rep1;
        else {
          if (rc.bit(isRepG2, state) === 0) dist = rep2;
          else {
            dist = rep3;
            rep3 = rep2;
          }
          rep2 = rep1;
        }
        rep1 = rep0;
        rep0 = dist;
      }
      len = repLenDec(ps);
      state = state < 7 ? 8 : 11;
    } else {
      rep3 = rep2;
      rep2 = rep1;
      rep1 = rep0;
      len = lenDec(ps);
      state = state < 7 ? 7 : 10;
      rep0 = distance(len);
      if (rep0 === 0xffffffff) break;
    }
    if (rep0 >= pos) throw new Error("lzma: distance before the start");
    for (len += 2; len > 0 && pos < out.length; len--, pos++) out[pos] = out[pos - rep0 - 1];
  }
}
