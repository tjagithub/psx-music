// The LZ of Sunsoft's Hard Edge, made of u16 units: a flag word (high bit first, 1 = literal), then 16 units.
// A copy unit holds the distance back (12 bits, in units) and the length minus 2 (4 bits); 0 ends the data.
import {u16} from "./bytes";

/** Repeats what is `dist` units back in `out`, whose first n units are set; false if it cannot. */
function copy(out: Uint16Array, n: number, dist: number, len: number): boolean {
  if (dist === 0 || dist > n || n + len > out.length) return false;
  for (let k = n; k < n + len; k++) out[k] = out[k - dist];
  return true;
}

function toBytes(units: Uint16Array): Uint8Array {
  const out = new Uint8Array(units.length * 2);
  const v = new DataView(out.buffer);
  units.forEach((x, i) => v.setUint16(i * 2, x, true));
  return out;
}

interface Unpacked {
  data: Uint8Array;
  /** How many packed bytes were read. */
  used: number;
}

const whole = (out: Uint16Array, n: number, used: number): Unpacked | null =>
  n === out.length ? {data: toBytes(out), used} : null;

/** Where unit i is in the packed data, after the flag word of its group of 16. */
const place = (i: number): number => (i >> 4) * 34 + 2 + (i & 15) * 2;

/** Unpacks `size` bytes from `d`; null when they do not end there. `cut` allows a missing end mark. */
export function unLz16(d: Uint8Array, size: number, cut = false): Unpacked | null {
  if (size & 1) return null;
  const out = new Uint16Array(size >> 1);
  let n = 0;
  let i = 0;
  for (; !cut || n < out.length; i++) {
    const p = place(i);
    if (p + 2 > d.length) return null;
    const unit = u16(d, p);
    if ((u16(d, (i >> 4) * 34) << (i & 15)) & 0x8000) {
      if (n >= out.length) return null;
      out[n++] = unit;
      continue;
    }
    if (unit === 0) return whole(out, n, p + 2);
    const len = (unit & 15) + 2;
    if (!copy(out, n, unit >> 4, len)) return null;
    n += len;
  }
  return whole(out, n, place(i));
}
