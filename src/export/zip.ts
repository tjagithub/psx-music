// Store-only ZIP writer (no compression: PCM audio barely deflates). Entries are kept as Blobs to spare memory.
const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});

export function crc32(d: Uint8Array): number {
  let c = -1;
  for (let i = 0; i < d.length; i++) c = CRC[(c ^ d[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

/** Reads a zip this module wrote (store-only, under 4 GB), checking each entry's CRC. */
export function unzip(d: Uint8Array): Map<string, Uint8Array> {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const end = d.length - 22;
  if (end < 0 || v.getUint32(end, true) !== 0x06054b50) throw new Error("not a zip, or cut short");
  const out = new Map<string, Uint8Array>();
  let at = v.getUint32(end + 16, true);
  for (let i = v.getUint16(end + 10, true); i > 0; i--) {
    if (v.getUint16(at + 10, true) !== 0) throw new Error("compressed zip entry");
    const size = v.getUint32(at + 24, true);
    const len = v.getUint16(at + 28, true);
    const local = v.getUint32(at + 42, true);
    const name = new TextDecoder().decode(d.subarray(at + 46, at + 46 + len));
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const data = d.subarray(start, start + size);
    if (crc32(data) !== v.getUint32(at + 16, true)) throw new Error("damaged zip entry " + name);
    out.set(name, data);
    at += 46 + len + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
  }
  return out;
}

export class ZipWriter {
  private parts: BlobPart[] = [];
  private central: Uint8Array[] = [];
  private offset = 0;
  count = 0;

  /** Bytes the zip will take, without its 22-byte end record. */
  get size(): number {
    return this.central.reduce((s, c) => s + c.length, this.offset);
  }

  add(name: string, data: Uint8Array): void {
    const fname = new TextEncoder().encode(name);
    const crc = crc32(data);
    const local = new Uint8Array(30 + fname.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(12, 0x21, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, fname.length, true);
    local.set(fname, 30);
    const cen = new Uint8Array(46 + fname.length);
    const cv = new DataView(cen.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(14, 0x21, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, fname.length, true);
    cv.setUint32(42, this.offset, true);
    cen.set(fname, 46);
    this.parts.push(local, new Blob([data as BlobPart]));
    this.central.push(cen);
    this.offset += local.length + data.length;
    this.count++;
  }

  blob(): Blob {
    const size = this.central.reduce((s, c) => s + c.length, 0);
    const end = new Uint8Array(22);
    const ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, this.count, true);
    ev.setUint16(10, this.count, true);
    ev.setUint32(12, size, true);
    ev.setUint32(16, this.offset, true);
    return new Blob([...this.parts, ...(this.central as BlobPart[]), end], {
      type: "application/zip",
    });
  }
}
