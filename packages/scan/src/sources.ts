import {ascii} from "@psx/disc/bytes";
import {Chd} from "./chd";
import {FRAME} from "./chd-codecs";
import {indexEcm, readEcm} from "./ecm";

/** Random-access bytes. Disc images expose their logical 2048-byte sector space. */
export interface Source {
  readonly size: number;
  read(off: number, len: number): Promise<Uint8Array>;
}

export function memorySource(d: Uint8Array): Source {
  return {size: d.length, read: async (o, n) => d.subarray(o, Math.min(d.length, o + n))};
}

export function blobSource(b: Blob): Source {
  return {
    size: b.size,
    read: async (o, n) => new Uint8Array(await b.slice(o, Math.min(b.size, o + n)).arrayBuffer()),
  };
}

/** Part of a source, such as one file of a disc. */
export const partOf = (s: Source, at: number, size: number): Source => ({
  size,
  read: (o, n) => s.read(at + o, Math.max(0, Math.min(n, size - o))),
});

const RAW = 2352;
type RawBytes = (from: number, to: number) => Promise<Uint8Array>;
const blobBytes =
  (b: Blob): RawBytes =>
  async (from, to) =>
    new Uint8Array(await b.slice(from, to).arrayBuffer());
const isSync = (d: Uint8Array, o: number): boolean => {
  if (d[o] !== 0 || d[o + 11] !== 0) return false;
  for (let i = 1; i < 11; i++) if (d[o + i] !== 0xff) return false;
  return true;
};

/** Copies the user data of the raw sector at r: Mode 1 at 16, Mode 2 at 24. Audio sectors stay zero. */
function userData(raw: Uint8Array, r: number, out: Uint8Array, at: number): void {
  if (!isSync(raw, r)) return;
  const data = raw[r + 15] === 2 ? 24 : 16;
  out.set(raw.subarray(r + data, r + data + 2048), at);
}

/** Raw 2352-byte sector image (BIN/IMG): maps user data of Mode 1 and Mode 2 sectors. */
function rawSource(total: number, bytes: RawBytes): Source {
  const size = Math.floor(total / RAW) * 2048;
  return {
    size,
    async read(o, n) {
      n = Math.min(n, size - o);
      if (n <= 0) return new Uint8Array(0);
      const first = Math.floor(o / 2048);
      const last = Math.floor((o + n - 1) / 2048);
      const raw = await bytes(first * RAW, (last + 1) * RAW);
      const out = new Uint8Array((last - first + 1) * 2048);
      for (let s = 0; s <= last - first; s++) userData(raw, s * RAW, out, s * 2048);
      const start = o - first * 2048;
      return out.subarray(start, start + n);
    },
  };
}

/** Cooked CHD track types: where the 2048 user bytes start in each frame. */
const COOKED: Record<string, number> = {
  DVD: 0,
  MODE1: 0,
  MODE2_FORM1: 0,
  MODE2: 8,
  MODE2_FORM_MIX: 8,
  MODE2_FORM2: 8,
};

/** The first data track of a CHD, as 2048-byte sectors. */
export function chdSource(chd: Chd): Source {
  const t = chd.dataTrack;
  const cooked = COOKED[t.type];
  const size = t.frames * 2048;
  const per = chd.hunkBytes / chd.frame;
  return {
    size,
    async read(o, n) {
      n = Math.min(n, size - o);
      if (n <= 0) return new Uint8Array(0);
      const first = Math.floor(o / 2048);
      const last = Math.floor((o + n - 1) / 2048);
      const out = new Uint8Array((last - first + 1) * 2048);
      const f0 = t.start + first;
      const h0 = Math.floor(f0 / per);
      const hunks = await Promise.all(chd.range(h0, Math.floor((t.start + last) / per)));
      for (let s = 0; s <= last - first; s++) {
        const f = f0 + s;
        const raw = hunks[Math.floor(f / per) - h0];
        const r = (f % per) * chd.frame;
        if (cooked === undefined) userData(raw, r, out, s * 2048);
        else out.set(raw.subarray(r + cooked, r + cooked + 2048), s * 2048);
      }
      const start = o - first * 2048;
      return out.subarray(start, start + n);
    },
  };
}

/** Count raw 2352-byte sectors from lba, numbered as in the file system. */
export type RawReader = (lba: number, count: number) => Promise<Uint8Array>;

export interface Disc {
  src: Source;
  format: "bin" | "iso" | "chd" | "ecm";
  chd?: Chd;
  /** Raw CD sectors; a DVD and an ISO have none. */
  raw?: RawReader;
}

export const rawBin =
  (b: Blob): RawReader =>
  async (lba, count) =>
    new Uint8Array(await b.slice(lba * RAW, (lba + count) * RAW).arrayBuffer());

/** Raw sectors of a CHD's data track; cooked Mode 2 frames get a sync and header put back in front. */
export function rawChd(chd: Chd): RawReader {
  const t = chd.dataTrack;
  const cooked = COOKED[t.type] !== undefined;
  const per = chd.hunkBytes / FRAME;
  return async (lba, count) => {
    count = Math.max(0, Math.min(count, t.frames - lba));
    const out = new Uint8Array(count * RAW);
    if (!count) return out;
    const f0 = t.start + lba;
    const h0 = Math.floor(f0 / per);
    const hunks = await Promise.all(chd.range(h0, Math.floor((f0 + count - 1) / per)));
    for (let s = 0; s < count; s++) {
      const raw = hunks[Math.floor((f0 + s) / per) - h0];
      const r = ((f0 + s) % per) * FRAME;
      if (cooked) {
        out.fill(0xff, s * RAW + 1, s * RAW + 11);
        out[s * RAW + 15] = t.type === "MODE1" ? 1 : 2;
        out.set(raw.subarray(r, r + RAW - 16), s * RAW + 16);
      } else {
        out.set(raw.subarray(r, r + RAW), s * RAW);
      }
    }
    return out;
  };
}

/** The same disc, whose reads fail once the signal is aborted. */
export function cancellable(d: Disc, signal?: AbortSignal): Disc {
  if (!signal) return d;
  const {src, raw} = d;
  return {
    ...d,
    src: {
      size: src.size,
      async read(o, n) {
        signal.throwIfAborted();
        return src.read(o, n);
      },
    },
    raw:
      raw
      && (async (lba, count) => {
        signal.throwIfAborted();
        return raw(lba, count);
      }),
  };
}

export async function openDisc(b: Blob): Promise<Disc | null> {
  const head = new Uint8Array(await b.slice(0, RAW * 17).arrayBuffer());
  if (ascii(head, 0, 8) === "MComprHD") {
    const chd = await Chd.open(b);
    return {src: chdSource(chd), format: "chd", chd, raw: chd.dvd ? undefined : rawChd(chd)};
  }
  if (ascii(head, 0, 3) === "ECM" && head[3] === 0) {
    const ix = await indexEcm(b);
    const bytes: RawBytes = (from, to) => readEcm(b, ix, from, to - from);
    const raw: RawReader = (lba, count) => bytes(lba * RAW, (lba + count) * RAW);
    return {src: rawSource(ix.size, bytes), format: "ecm", raw};
  }
  if (b.size % RAW === 0 && b.size >= RAW * 17 && isSync(head, 0))
    return {src: rawSource(b.size, blobBytes(b)), format: "bin", raw: rawBin(b)};
  if (b.size >= 17 * 2048 && ascii(head, 16 * 2048 + 1, 5) === "CD001")
    return {src: blobSource(b), format: "iso"};
  return null;
}
