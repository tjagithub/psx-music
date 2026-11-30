export const u16 = (d: Uint8Array, o: number): number => d[o] | (d[o + 1] << 8);
export const s16 = (d: Uint8Array, o: number): number => (u16(d, o) << 16) >> 16;
export const u32 = (d: Uint8Array, o: number): number =>
  (d[o] | (d[o + 1] << 8) | (d[o + 2] << 16) | (d[o + 3] << 24)) >>> 0;
export const u16be = (d: Uint8Array, o: number): number => (d[o] << 8) | d[o + 1];
export const u24be = (d: Uint8Array, o: number): number =>
  (d[o] << 16) | (d[o + 1] << 8) | d[o + 2];
export const u32be = (d: Uint8Array, o: number): number =>
  ((d[o] << 24) | (d[o + 1] << 16) | (d[o + 2] << 8) | d[o + 3]) >>> 0;

export function ascii(d: Uint8Array, o: number, n: number): string {
  let s = "";
  for (let i = 0; i < n && o + i < d.length; i++) {
    const c = d[o + i];
    if (c === 0) break;
    s += String.fromCharCode(c);
  }
  return s;
}

export const hex = (n: number, width = 0): string =>
  "0x" + n.toString(16).toUpperCase().padStart(width, "0");
