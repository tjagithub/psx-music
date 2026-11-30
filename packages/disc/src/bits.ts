/** MSB-first bit reader, as CHD maps and FLAC frames use. Reads past the end give zeros. */
export class BitReader {
  pos = 0;
  constructor(readonly d: Uint8Array) {}

  read(n: number): number {
    let v = 0;
    while (n > 0) {
      const i = this.pos >> 3;
      const byte = i < this.d.length ? this.d[i] : 0;
      const off = this.pos & 7;
      const take = Math.min(n, 8 - off);
      v = v * (1 << take) + ((byte >> (8 - off - take)) & ((1 << take) - 1));
      this.pos += take;
      n -= take;
    }
    return v;
  }

  peek(n: number): number {
    const p = this.pos;
    const v = this.read(n);
    this.pos = p;
    return v;
  }

  signed(n: number): number {
    const v = this.read(n);
    return n && v >= 2 ** (n - 1) ? v - 2 ** n : v;
  }

  /** Counts zero bits up to the next one bit, and consumes that one bit. */
  unary(): number {
    let q = 0;
    const end = this.d.length * 8;
    while (this.pos < end) {
      const off = this.pos & 7;
      const rest = (this.d[this.pos >> 3] << off) & 0xff;
      if (rest === 0) {
        q += 8 - off;
        this.pos += 8 - off;
        continue;
      }
      const z = Math.clz32(rest) - 24;
      this.pos += z + 1;
      return q + z;
    }
    throw new Error("bitstream ended inside a unary code");
  }

  align(): void {
    this.pos = (this.pos + 7) & ~7;
  }

  get byte(): number {
    return this.pos >> 3;
  }
}

/** CRC-16/CCITT (init 0xffff), as CHD uses for its map and hunks. */
const CRC = new Uint16Array(256).map((_, i) => {
  let c = i << 8;
  for (let k = 0; k < 8; k++) c = c & 0x8000 ? (c << 1) ^ 0x1021 : c << 1;
  return c & 0xffff;
});
export function crc16(d: Uint8Array): number {
  let c = 0xffff;
  for (let i = 0; i < d.length; i++) c = ((c << 8) ^ CRC[((c >> 8) ^ d[i]) & 0xff]) & 0xffff;
  return c;
}
