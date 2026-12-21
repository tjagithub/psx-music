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

const probs = (n: number): Uint16Array => new Uint16Array(n).fill(PROB_INIT);

// What a repeat or a match returns when there is nothing left to copy.
const DONE = -1;
const END = -2;

/** The LZMA models and match history for one stream writing into `out`. */
class LzmaStream {
  private rc: RangeDecoder;
  private isMatch = probs(192);
  private isRep = probs(12);
  private isRepG0 = probs(12);
  private isRepG1 = probs(12);
  private isRepG2 = probs(12);
  private isRep0Long = probs(192);
  private lit: Uint16Array;
  private posSlot = probs(256);
  private posSpec = probs(115);
  private align = probs(16);
  private lenDec: (ps: number) => number;
  private repLenDec: (ps: number) => number;
  private pbMask: number;
  private lpMask: number;
  private state = 0;
  private rep0 = 0;
  private rep1 = 0;
  private rep2 = 0;
  private rep3 = 0;
  private pos = 0;

  constructor(
    src: Uint8Array,
    private out: Uint8Array,
    private lc: number,
    lp: number,
    pb: number,
  ) {
    this.rc = new RangeDecoder(src);
    this.lit = probs(0x300 << (lc + lp));
    this.lenDec = lenDecoder(this.rc);
    this.repLenDec = lenDecoder(this.rc);
    this.pbMask = (1 << pb) - 1;
    this.lpMask = (1 << lp) - 1;
  }

  run(): void {
    while (this.pos < this.out.length) {
      const ps = this.pos & this.pbMask;
      if (this.rc.bit(this.isMatch, (this.state << 4) + ps) === 0) {
        this.literal();
        continue;
      }
      const len = this.rc.bit(this.isRep, this.state) ? this.repeat(ps) : this.match(ps);
      if (len === END) break;
      if (len !== DONE) this.copy(len);
    }
  }

  private literal(): void {
    const {rc, lit, out, pos, state} = this;
    const prev = pos > 0 ? out[pos - 1] : 0;
    const base = 0x300 * (((pos & this.lpMask) << this.lc) + (prev >> (8 - this.lc)));
    let sym = state >= 7 ? this.matchedBits(base) : 1;
    while (sym < 0x100) sym = (sym << 1) | rc.bit(lit, base + sym);
    out[this.pos++] = sym & 0xff;
    this.state = state < 4 ? 0 : state < 10 ? state - 3 : state - 6;
  }

  /** Literal bits decoded against the byte at rep0, until the two first differ. */
  private matchedBits(base: number): number {
    let mb = this.out[this.pos - this.rep0 - 1];
    let sym = 1;
    do {
      const m = (mb >> 7) & 1;
      mb <<= 1;
      const b = this.rc.bit(this.lit, base + ((1 + m) << 8) + sym);
      sym = (sym << 1) | b;
      if (m !== b) break;
    } while (sym < 0x100);
    return sym;
  }

  /** A match at a recent distance: its coded length, or DONE after a one-byte repeat. */
  private repeat(ps: number): number {
    if (this.pos === 0) throw new Error("lzma: repeat before any data");
    if (this.rc.bit(this.isRepG0, this.state) === 0) {
      if (this.rc.bit(this.isRep0Long, (this.state << 4) + ps) === 0) {
        this.state = this.state < 7 ? 9 : 11;
        this.out[this.pos] = this.out[this.pos - this.rep0 - 1];
        this.pos++;
        return DONE;
      }
    } else this.promote();
    const len = this.repLenDec(ps);
    this.state = this.state < 7 ? 8 : 11;
    return len;
  }

  /** Moves one of the older distances to the front. */
  private promote(): void {
    let dist: number;
    if (this.rc.bit(this.isRepG1, this.state) === 0) dist = this.rep1;
    else {
      if (this.rc.bit(this.isRepG2, this.state) === 0) dist = this.rep2;
      else {
        dist = this.rep3;
        this.rep3 = this.rep2;
      }
      this.rep2 = this.rep1;
    }
    this.rep1 = this.rep0;
    this.rep0 = dist;
  }

  /** A match at a new distance: its coded length, or END at the end marker. */
  private match(ps: number): number {
    this.rep3 = this.rep2;
    this.rep2 = this.rep1;
    this.rep1 = this.rep0;
    const len = this.lenDec(ps);
    this.state = this.state < 7 ? 7 : 10;
    this.rep0 = this.distance(len);
    return this.rep0 === 0xffffffff ? END : len;
  }

  private distance(len: number): number {
    const rc = this.rc;
    const slot = rc.tree(this.posSlot, Math.min(len, 3) << 6, 6);
    if (slot < 4) return slot;
    const nd = (slot >> 1) - 1;
    let dist = (2 | (slot & 1)) * 2 ** nd;
    if (slot < 14) return dist + rc.reverse(this.posSpec, dist - slot, nd);
    dist += rc.direct(nd - 4) * 16;
    return dist + rc.reverse(this.align, 0, 4);
  }

  private copy(len: number): void {
    const {out, rep0} = this;
    let pos = this.pos;
    if (rep0 >= pos) throw new Error("lzma: distance before the start");
    for (len += 2; len > 0 && pos < out.length; len--, pos++) out[pos] = out[pos - rep0 - 1];
    this.pos = pos;
  }
}

/** Fills `out` from a raw LZMA stream (lc/lp/pb as given, LZMA SDK defaults otherwise). */
export function lzmaDecode(src: Uint8Array, out: Uint8Array, lc = 3, lp = 0, pb = 2): void {
  new LzmaStream(src, out, lc, lp, pb).run();
}
