import { ascii } from '../formats/bytes';

/** Random-access bytes. Disc images expose their logical 2048-byte sector space. */
export interface Source {
  readonly size: number;
  read(off: number, len: number): Promise<Uint8Array>;
}

export function memorySource(d: Uint8Array): Source {
  return { size: d.length, read: async (o, n) => d.subarray(o, Math.min(d.length, o + n)) };
}

export function blobSource(b: Blob): Source {
  return {
    size: b.size,
    read: async (o, n) => new Uint8Array(await b.slice(o, Math.min(b.size, o + n)).arrayBuffer()),
  };
}

const RAW = 2352;
const isSync = (d: Uint8Array, o: number): boolean => {
  if (d[o] !== 0 || d[o + 11] !== 0) return false;
  for (let i = 1; i < 11; i++) if (d[o + i] !== 0xff) return false;
  return true;
};

/** Raw 2352-byte sector image (BIN/IMG): maps user data of Mode 1 and Mode 2 sectors. */
function rawSource(b: Blob): Source {
  const size = Math.floor(b.size / RAW) * 2048;
  return {
    size,
    async read(o, n) {
      n = Math.min(n, size - o);
      if (n <= 0) return new Uint8Array(0);
      const first = Math.floor(o / 2048);
      const last = Math.floor((o + n - 1) / 2048);
      const raw = new Uint8Array(await b.slice(first * RAW, (last + 1) * RAW).arrayBuffer());
      const out = new Uint8Array((last - first + 1) * 2048);
      for (let s = 0; s <= last - first; s++) {
        const r = s * RAW;
        if (!isSync(raw, r)) continue; // CD-DA audio sector
        const data = raw[r + 15] === 2 ? 24 : 16;
        out.set(raw.subarray(r + data, r + data + 2048), s * 2048);
      }
      const start = o - first * 2048;
      return out.subarray(start, start + n);
    },
  };
}

export interface Disc {
  src: Source;
  format: 'bin' | 'iso';
}

export async function openDisc(b: Blob): Promise<Disc | null> {
  const head = new Uint8Array(await b.slice(0, RAW * 17).arrayBuffer());
  if (b.size % RAW === 0 && b.size >= RAW * 17 && isSync(head, 0)) return { src: rawSource(b), format: 'bin' };
  if (b.size >= 17 * 2048 && ascii(head, 16 * 2048 + 1, 5) === 'CD001') return { src: blobSource(b), format: 'iso' };
  return null;
}
