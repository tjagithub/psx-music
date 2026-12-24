import {ascii} from "@psx/disc/bytes";
import {rebuildSector} from "@psx/disc/cd-ecc";
import {crc16} from "@psx/disc/bits";
import {decodeMap, Hunk, type HunkMap} from "@psx/disc/chd-map";
import {flacDecodeStereo} from "@psx/disc/flac";
import {lzmaDecode} from "@psx/disc/lzma";

// MAME CHD v5 CD images: hunks decode on demand (cdlz, cdzl, cdfl and their plain forms).
export const FRAME = 2448;
const SECTOR = 2352;
const be32 = (d: Uint8Array, o: number): number =>
  ((d[o] << 24) | (d[o + 1] << 16) | (d[o + 2] << 8) | d[o + 3]) >>> 0;
const be64 = (d: Uint8Array, o: number): number => be32(d, o) * 2 ** 32 + be32(d, o + 4);
const tag = (v: number): string =>
  v ? String.fromCharCode(v >>> 24, (v >> 16) & 255, (v >> 8) & 255, v & 255) : "";

async function inflateRaw(src: Uint8Array, len: number): Promise<Uint8Array> {
  const s = new Blob([src as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"));
  const d = new Uint8Array(await new Response(s).arrayBuffer());
  if (d.length < len) throw new Error("CHD: short deflate hunk");
  return d.subarray(0, len);
}

type Codec = (src: Uint8Array, out: Uint8Array) => Promise<void> | void;
const CODECS: Record<string, Codec> = {
  zlib: async (s, o) => o.set(await inflateRaw(s, o.length)),
  lzma: (s, o) => lzmaDecode(s, o),
  cdzl: (s, o) => cdCodec(s, o, async (b, n) => inflateRaw(b, n)),
  cdlz: (s, o) =>
    cdCodec(s, o, (b, n) => {
      const d = new Uint8Array(n);
      lzmaDecode(b, d);
      return d;
    }),
  cdfl: (s, o) => {
    const frames = o.length / FRAME;
    const pcm = new Uint8Array(frames * SECTOR);
    flacDecodeStereo(s, pcm);
    for (let f = 0; f < frames; f++) o.set(pcm.subarray(f * SECTOR, (f + 1) * SECTOR), f * FRAME);
  },
};

/** CD codecs: ECC flags, base length, sector data, then subcode (skipped: nothing reads it). */
async function cdCodec(
  src: Uint8Array,
  out: Uint8Array,
  base: (b: Uint8Array, n: number) => Promise<Uint8Array> | Uint8Array,
): Promise<void> {
  const frames = out.length / FRAME;
  const eccBytes = (frames + 7) >> 3;
  const wide = out.length >= 65536;
  let len = (src[eccBytes] << 8) | src[eccBytes + 1];
  if (wide) len = (len << 8) | src[eccBytes + 2];
  const head = eccBytes + (wide ? 3 : 2);
  const data = await base(src.subarray(head, head + len), frames * SECTOR);
  for (let f = 0; f < frames; f++) {
    out.set(data.subarray(f * SECTOR, (f + 1) * SECTOR), f * FRAME);
    if (src[f >> 3] & (1 << (f & 7))) rebuildSector(out, f * FRAME);
  }
}

/** Decodes one compressed hunk of `size` bytes with the named codec. */
export async function decodeHunk(
  codec: string,
  src: Uint8Array,
  size: number,
): Promise<Uint8Array> {
  const out = new Uint8Array(size);
  await CODECS[codec](src, out);
  return out;
}

/** Decodes hunks elsewhere (worker threads); `src` may be transferred. */
export interface HunkPool {
  decode(codec: string, src: Uint8Array, size: number): Promise<Uint8Array>;
}
let pool: HunkPool | null = null;
export const useHunkPool = (p: HunkPool | null): void => {
  pool = p;
};

export interface ChdTrack {
  type: string;
  frames: number;
  /** First frame of the track's data in the CHD, after any stored pregap */
  start: number;
}

export class Chd {
  private cache = new Map<number, Promise<Uint8Array>>();
  private constructor(
    private b: Blob,
    readonly hunkBytes: number,
    readonly map: HunkMap,
    private codecs: string[],
    readonly tracks: ChdTrack[],
  ) {}

  static async open(b: Blob): Promise<Chd> {
    const read = async (o: number, n: number) =>
      new Uint8Array(await b.slice(o, o + n).arrayBuffer());
    const h = await read(0, 124);
    if (ascii(h, 0, 8) !== "MComprHD") throw new Error("not a CHD file");
    const version = be32(h, 12);
    if (version !== 5)
      throw new Error("CHD version " + version + " is not supported: convert it with chdman copy");
    if (h.subarray(104, 124).some((x) => x))
      throw new Error("This CHD needs a parent CHD, which is not supported");
    const names = [16, 20, 24, 28].map((o) => tag(be32(h, o)));
    const bad = names.filter((n) => n && !CODECS[n]);
    if (bad.length > 0)
      throw new Error(
        "CHD codec "
          + bad.join(", ")
          + " is not supported: recreate it with chdman createcd defaults",
      );
    const logical = be64(h, 32);
    const mapOff = be64(h, 40);
    const hunkBytes = be32(h, 56);
    const unitBytes = be32(h, 60);
    if (hunkBytes % FRAME) throw new Error("not a CD CHD (hunk size " + hunkBytes + ")");
    const hunks = Math.ceil(logical / hunkBytes);
    let map: HunkMap;
    if (names[0]) {
      const head = await read(mapOff, 16);
      map = decodeMap(head, await read(mapOff + 16, be32(head, 0)), hunks, hunkBytes, unitBytes);
    } else {
      const raw = await read(mapOff, hunks * 4);
      map = {
        type: new Uint8Array(hunks).fill(Hunk.None),
        length: new Uint32Array(hunks).fill(hunkBytes),
        offset: new Float64Array(hunks),
        crc: new Uint16Array(hunks),
      };
      for (let i = 0; i < hunks; i++) map.offset[i] = be32(raw, i * 4) * hunkBytes;
    }
    const tracks = await readTracks(read, be64(h, 48));
    if (tracks.length === 0)
      throw new Error("CHD has no CD track list: only CD images are supported");
    return new Chd(b, hunkBytes, map, names, tracks);
  }

  get hunks(): number {
    return this.map.type.length;
  }

  hunk(i: number): Promise<Uint8Array> {
    const p = this.cache.get(i);
    if (p) {
      this.cache.delete(i);
      this.cache.set(i, p);
      return p;
    }
    return this.remember(i, this.load(i));
  }

  /** Hunks a..b, with the compressed bytes of uncached ones fetched in one read. */
  range(a: number, b: number): Promise<Uint8Array>[] {
    const {type, offset, length} = this.map;
    const out: Promise<Uint8Array>[] = [];
    const miss: number[] = [];
    for (let i = a; i <= b; i++) {
      if (this.cache.has(i) || type[i] === Hunk.Self || type[i] === Hunk.Parent)
        out[i - a] = this.hunk(i);
      else miss.push(i);
    }
    if (miss.length === 0) return out;
    const lo = Math.min(...miss.map((i) => offset[i]));
    const hi = Math.max(...miss.map((i) => offset[i] + length[i]));
    const buf = this.b
      .slice(lo, hi)
      .arrayBuffer()
      .then((x) => new Uint8Array(x));
    for (const i of miss)
      out[i - a] = this.remember(
        i,
        buf.then((d) => this.load(i, d.subarray(offset[i] - lo, offset[i] - lo + length[i]))),
      );
    return out;
  }

  private remember(i: number, p: Promise<Uint8Array>): Promise<Uint8Array> {
    this.cache.set(i, p);
    p.catch(() => this.cache.delete(i));
    if (this.cache.size > 64) this.cache.delete(this.cache.keys().next().value as number);
    return p;
  }

  /** True when hunk i decodes to the checksum its map entry stores (copies and raw maps have none). */
  async verify(i: number): Promise<boolean> {
    const t = this.map.type[i];
    if (t === Hunk.Self || (!this.map.crc[i] && t === Hunk.None)) return true;
    return crc16(await this.hunk(i)) === this.map.crc[i];
  }

  private async load(i: number, src?: Uint8Array): Promise<Uint8Array> {
    const {type, offset, length} = this.map;
    const t = type[i];
    if (t === Hunk.Self) return this.hunk(offset[i]);
    if (t === Hunk.Parent) throw new Error("CHD hunk needs a parent CHD");
    src ??= new Uint8Array(await this.b.slice(offset[i], offset[i] + length[i]).arrayBuffer());
    if (t === Hunk.None) return src.slice();
    const codec = this.codecs[t];
    if (!codec) throw new Error("CHD hunk uses an empty codec slot");
    return pool
      ? pool.decode(codec, src.slice(), this.hunkBytes)
      : decodeHunk(codec, src, this.hunkBytes);
  }

  /** The 2352 bytes of CHD frame f. */
  async sector(f: number): Promise<Uint8Array> {
    const per = this.hunkBytes / FRAME;
    const h = await this.hunk(Math.floor(f / per));
    const o = (f % per) * FRAME;
    return h.subarray(o, o + SECTOR);
  }
}

async function readTracks(
  read: (o: number, n: number) => Promise<Uint8Array>,
  off: number,
): Promise<ChdTrack[]> {
  const out: ChdTrack[] = [];
  let at = 0;
  for (let guard = 0; off && guard < 1000; guard++) {
    // optilint-disable-next-line await-in-loop -- a linked list: each entry gives the next one's offset
    const e = await read(off, 16);
    const kind = ascii(e, 0, 4);
    const len = ((e[5] << 16) | (e[6] << 8) | e[7]) >>> 0;
    if (kind === "CHT2" || kind === "CHTR") {
      const text = ascii(await read(off + 16, len), 0, len);
      const get = (k: string) => text.match(new RegExp(k + ":(\\S+)"))?.[1] ?? "";
      const frames = Number(get("FRAMES"));
      const stored = get("PGTYPE").startsWith("V") ? Number(get("PREGAP")) : 0;
      out.push({type: get("TYPE"), frames: frames - stored, start: at + stored});
      at += (frames + 3) & ~3;
    }
    off = be64(e, 8);
  }
  return out;
}
