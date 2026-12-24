import {BitReader} from "./bits";

// FLAC frame decoder (no stream header), as CHD stores CD audio hunks.
function residual(br: BitReader, s: Int32Array, order: number): void {
  const method = br.read(2);
  if (method > 1) throw new Error("flac: bad residual method");
  const pbits = method === 0 ? 4 : 5;
  const esc = method === 0 ? 15 : 31;
  const po = br.read(4);
  const n = s.length;
  let i = order;
  for (let p = 0; p < 1 << po; p++) {
    const cnt = p === 0 ? (n >> po) - order : n >> po;
    const k = br.read(pbits);
    i = k === esc ? rawRun(br, s, i, cnt) : riceRun(br, s, i, cnt, k);
  }
}

/** An escaped partition: fixed-width samples. Returns the next index. */
function rawRun(br: BitReader, s: Int32Array, i: number, cnt: number): number {
  const nb = br.read(5);
  for (let j = 0; j < cnt; j++) s[i++] = nb ? br.signed(nb) : 0;
  return i;
}

function riceRun(br: BitReader, s: Int32Array, i: number, cnt: number, k: number): number {
  for (let j = 0; j < cnt; j++) {
    const v = br.unary() * 2 ** k + br.read(k);
    s[i++] = v % 2 ? -(v + 1) / 2 : v / 2;
  }
  return i;
}

const FIXED = [[], [1], [2, -1], [3, -3, 1], [4, -6, 4, -1]];

/** The count of low zero bits left out of every sample in a subframe. */
function wastedBits(br: BitReader): number {
  if (!br.read(1)) return 0;
  let wasted = 1;
  // Past the end every bit reads as zero, so a damaged stream needs a limit.
  while (!br.read(1)) if (++wasted > 32) throw new Error("flac: bad wasted bits");
  return wasted;
}

/** A fixed or LPC subframe: warm-up samples, coefficients, then the residual. */
function predicted(br: BitReader, s: Int32Array, type: number, bps: number): void {
  const fixed = type >= 8 && type <= 12;
  if (!fixed && type < 32) throw new Error("flac: bad subframe type " + type);
  const order = fixed ? type - 8 : type - 31;
  for (let i = 0; i < order; i++) s[i] = br.signed(bps);
  let coef: number[] = FIXED[order];
  let shift = 0;
  if (!fixed) {
    const prec = br.read(4) + 1;
    shift = br.signed(5);
    coef = [];
    for (let i = 0; i < order; i++) coef.push(br.signed(prec));
  }
  residual(br, s, order);
  restore(s, coef, order, 2 ** Math.max(0, shift));
}

/** Adds the prediction from earlier samples back onto the residual. */
function restore(s: Int32Array, coef: number[], order: number, div: number): void {
  for (let i = order; i < s.length; i++) {
    let sum = 0;
    for (let j = 0; j < order; j++) sum += coef[j] * s[i - 1 - j];
    s[i] += Math.floor(sum / div);
  }
}

function subframe(br: BitReader, n: number, bps: number): Int32Array {
  br.read(1);
  const type = br.read(6);
  const wasted = wastedBits(br);
  bps -= wasted;
  const s = new Int32Array(n);
  if (type === 0) s.fill(br.signed(bps));
  else if (type === 1) for (let i = 0; i < n; i++) s[i] = br.signed(bps);
  else predicted(br, s, type, bps);
  if (wasted) for (let i = 0; i < n; i++) s[i] *= 2 ** wasted;
  return s;
}

/** Skips the UTF-8 style frame or sample number. */
function skipNumber(br: BitReader): void {
  const first = br.read(8);
  for (let m = 0x40; first & 0x80 && first & m; m >>= 1) br.read(8);
}

/** Samples per channel for a block size code; codes 6 and 7 read it from the header. */
function blockSize(br: BitReader, code: number): number {
  if (code === 1) return 192;
  if (code <= 5) return 576 << (code - 2);
  if (code === 6) return br.read(8) + 1;
  if (code === 7) return br.read(16) + 1;
  return 256 << (code - 8);
}

/** Undoes left/side (8), side/right (9) and mid/side (10) coding in place. */
function decorrelate(ch: Int32Array[], chan: number, n: number): void {
  const [a, b] = ch;
  for (let i = 0; chan >= 8 && i < n; i++) {
    if (chan === 8) b[i] = a[i] - b[i];
    else if (chan === 9) a[i] += b[i];
    else {
      const mid = a[i] * 2 + (b[i] & 1);
      a[i] = (mid + b[i]) >> 1;
      b[i] = (mid - b[i]) >> 1;
    }
  }
}

function frame(br: BitReader, defBps: number): Int32Array[] {
  if (br.read(14) !== 0x3ffe) throw new Error("flac: lost frame sync");
  br.read(2);
  const bs = br.read(4);
  const sr = br.read(4);
  const chan = br.read(4);
  const ss = br.read(3);
  br.read(1);
  skipNumber(br);
  const n = blockSize(br, bs);
  if (sr === 12) br.read(8);
  else if (sr === 13 || sr === 14) br.read(16);
  br.read(8);
  const bps = [defBps, 8, 12, defBps, 16, 20, 24, 32][ss];
  const count = chan < 8 ? chan + 1 : 2;
  const side = chan === 8 || chan === 10 ? 1 : chan === 9 ? 0 : -1;
  const ch: Int32Array[] = [];
  for (let c = 0; c < count; c++) ch.push(subframe(br, n, bps + (c === side ? 1 : 0)));
  br.align();
  br.read(16);
  decorrelate(ch, chan, n);
  return ch;
}

/** Decodes 16-bit stereo frames into `out` as interleaved samples (big-endian unless `le`). */
export function flacDecodeStereo(src: Uint8Array, out: Uint8Array, le = false): number {
  const br = new BitReader(src);
  const total = out.length >> 2;
  const [hi, lo] = le ? [1, 0] : [0, 1];
  let at = 0;
  while (at < total) {
    const [l, r] = frame(br, 16);
    for (let i = 0; i < l.length && at < total; i++, at++) {
      const o = at * 4;
      out[o + hi] = (l[i] >> 8) & 0xff;
      out[o + lo] = l[i] & 0xff;
      out[o + 2 + hi] = (r[i] >> 8) & 0xff;
      out[o + 2 + lo] = r[i] & 0xff;
    }
  }
  return br.byte;
}
