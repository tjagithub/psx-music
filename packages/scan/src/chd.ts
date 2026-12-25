import {ascii} from "@psx/disc/bytes";
import {decodeMap, Hunk, type HunkMap} from "@psx/disc/chd-map";
import {checked, CODECS, type Decoded, decodeHunk, DVD_SECTOR, FRAME, SECTOR} from "./chd-codecs";

// MAME CHD v5 images of CDs and DVDs: hunks decode on demand.
const be32 = (d: Uint8Array, o: number): number =>
  ((d[o] << 24) | (d[o + 1] << 16) | (d[o + 2] << 8) | d[o + 3]) >>> 0;
const be64 = (d: Uint8Array, o: number): number => be32(d, o) * 2 ** 32 + be32(d, o + 4);
const tag = (v: number): string =>
  v ? String.fromCharCode(v >>> 24, (v >> 16) & 255, (v >> 8) & 255, v & 255) : "";

/** Decodes hunks elsewhere (worker threads); `src` may be transferred. */
export interface HunkPool {
  decode(codec: string, src: Uint8Array, size: number, crc?: number): Promise<Decoded>;
}
let pool: HunkPool | null = null;
export const useHunkPool = (p: HunkPool | null): void => {
  pool = p;
};

// Above the longest CD (99 minutes) and chdman's largest hunk: a damaged header can claim any size.
const MAX_FRAMES = 500_000;
/** Above a dual-layer DVD. */
const MAX_DVD = 4_500_000;
const MAX_HUNK = 1 << 20;

/** Decoded hunks kept: a DVD's are small, so it keeps more of them. */
const CACHE_BYTES = 2 << 20;

function checkSizes(logical: number, hunkBytes: number, frame: number): void {
  const dvd = frame === DVD_SECTOR;
  const not = dvd ? "not a DVD CHD (" : "not a CD CHD (";
  if (hunkBytes === 0 || hunkBytes > MAX_HUNK || hunkBytes % frame)
    throw new Error(not + "hunk size " + hunkBytes + ")");
  if (logical > (dvd ? MAX_DVD : MAX_FRAMES) * frame) throw new Error(not + logical + " bytes)");
}

export interface ChdTrack {
  type: string;
  frames: number;
  /** First frame of the track's data in the CHD, after any stored pregap */
  start: number;
}

export class Chd {
  /** Hunks read so far that do not match their checksum. */
  readonly damaged = new Set<number>();
  private cache = new Map<number, Promise<Uint8Array>>();
  private constructor(
    private b: Blob,
    readonly hunkBytes: number,
    /** Bytes a sector takes: a CD's has its subcode after it, a DVD's is only data. */
    readonly frame: number,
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
        "CHD codec " + bad.join(", ") + " is not supported: convert it with chdman copy",
      );
    const logical = be64(h, 32);
    const mapOff = be64(h, 40);
    const hunkBytes = be32(h, 56);
    const unitBytes = be32(h, 60);
    const frame = unitBytes === DVD_SECTOR ? DVD_SECTOR : FRAME;
    checkSizes(logical, hunkBytes, frame);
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
    const tracks = await readTracks(read, be64(h, 48), Math.floor(logical / frame));
    if (tracks.length === 0)
      throw new Error("CHD has no CD track list or DVD mark: only disc images are supported");
    return new Chd(b, hunkBytes, frame, map, names, tracks);
  }

  get dvd(): boolean {
    return this.frame === DVD_SECTOR;
  }

  get hunks(): number {
    return this.map.type.length;
  }

  /** The track that holds the file system. */
  get dataTrack(): ChdTrack {
    return this.tracks.find((t) => t.type !== "AUDIO") ?? this.tracks[0];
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
    if (this.cache.size > Math.max(64, CACHE_BYTES / this.hunkBytes))
      this.cache.delete(this.cache.keys().next().value as number);
    return p;
  }

  private async load(i: number, src?: Uint8Array): Promise<Uint8Array> {
    const {type, offset, length} = this.map;
    const t = type[i];
    if (t === Hunk.Self) return this.copy(i, offset[i]);
    if (t === Hunk.Parent) throw new Error("CHD hunk needs a parent CHD");
    src ??= new Uint8Array(await this.b.slice(offset[i], offset[i] + length[i]).arrayBuffer());
    const r = await this.decode(t, src, this.codecs[0] ? this.map.crc[i] : undefined);
    if (r.damaged) this.damaged.add(i);
    return r.data;
  }

  private async decode(type: number, src: Uint8Array, crc?: number): Promise<Decoded> {
    if (type === Hunk.None) {
      const data = new Uint8Array(this.hunkBytes);
      data.set(src);
      return src.length < data.length ? {data, damaged: true} : checked(data, crc);
    }
    const codec = this.codecs[type];
    if (!codec) throw new Error("CHD hunk uses an empty codec slot");
    return pool
      ? pool.decode(codec, src.slice(), this.hunkBytes, crc)
      : decodeHunk(codec, src, this.hunkBytes, crc);
  }

  /** Hunk i repeats an earlier one; a later one could lead back here and never end. */
  private async copy(i: number, from: number): Promise<Uint8Array> {
    if (from >= i) throw new Error("CHD map: hunk " + i + " copies a later one");
    const d = await this.hunk(from);
    if (this.damaged.has(from)) this.damaged.add(i);
    return d;
  }

  /** The 2352 bytes of CHD frame f, or 2048 of a DVD. */
  async sector(f: number): Promise<Uint8Array> {
    const per = this.hunkBytes / this.frame;
    const h = await this.hunk(Math.floor(f / per));
    const o = (f % per) * this.frame;
    return h.subarray(o, o + Math.min(SECTOR, this.frame));
  }
}

async function readTracks(
  read: (o: number, n: number) => Promise<Uint8Array>,
  off: number,
  sectors: number,
): Promise<ChdTrack[]> {
  const out: ChdTrack[] = [];
  let at = 0;
  for (let guard = 0; off && guard < 1000; guard++) {
    // optilint-disable-next-line await-in-loop -- a linked list: each entry gives the next one's offset
    const e = await read(off, 16);
    const kind = ascii(e, 0, 4);
    const len = ((e[5] << 16) | (e[6] << 8) | e[7]) >>> 0;
    if (kind === "DVD ") return [{type: "DVD", frames: sectors, start: 0}];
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
