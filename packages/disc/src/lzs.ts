// FF7 LZS: a u32 packed size, then LZSS with a 4 KB window. A control byte's bits (low first) mark literals (1) or 2-byte copies.
// A copy is a window position (12 bits) and length 3..18; the window starts filled with zeros and writes from 0xFEE.

/** True when `d` starts with a u32 that matches its packed size. */
export function isLzs(d: Uint8Array, size = d.length): boolean {
  return d.length >= 4 && (d[0] | (d[1] << 8) | (d[2] << 16)) + d[3] * 0x1000000 === size - 4;
}

/** Copies `len` bytes from `dist` back; before the start reads as zero. Returns the new length. */
function copyBack(out: Uint8Array, n: number, dist: number, len: number): number {
  for (let k = 0; k < len; k++, n++) out[n] = n - dist >= 0 ? out[n - dist] : 0;
  return n;
}

/** Unpacks FF7 LZS data; stops at `limit` bytes of output. */
export function unLzs(d: Uint8Array, limit = 1 << 24): Uint8Array {
  const end = Math.min(d.length, 4 + ((d[0] | (d[1] << 8) | (d[2] << 16)) + d[3] * 0x1000000));
  let out = new Uint8Array(Math.min(limit, Math.max(1024, (end - 4) * 3)));
  let n = 0;
  const grow = (need: number): void => {
    if (need <= out.length) return;
    const next = new Uint8Array(Math.min(limit, Math.max(need, out.length * 2)));
    next.set(out);
    out = next;
  };
  let p = 4;
  while (p < end && n < limit) {
    const ctrl = d[p++];
    for (let bit = 0; bit < 8 && p < end && n < limit; bit++) {
      if (ctrl & (1 << bit)) {
        grow(n + 1);
        out[n++] = d[p++];
        continue;
      }
      if (p + 1 >= end) {
        p = end;
        break;
      }
      const b0 = d[p++];
      const b1 = d[p++];
      const len = Math.min((b1 & 0x0f) + 3, limit - n);
      const dist = (n + 0xfee - (b0 | ((b1 & 0xf0) << 4))) & 0xfff || 0x1000;
      grow(n + len);
      n = copyBack(out, n, dist, len);
    }
  }
  return out.subarray(0, n);
}
