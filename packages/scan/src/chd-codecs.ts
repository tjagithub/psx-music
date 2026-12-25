import {rebuildSector} from "@psx/disc/cd-ecc";
import {crc16} from "@psx/disc/bits";
import {huffDecode} from "@psx/disc/chd-huff";
import {flacDecodeStereo} from "@psx/disc/flac";
import {lzmaDecode, lzmaReady} from "@psx/disc/lzma";

/** A CHD's CD frame: the raw sector, then its subcode. */
export const FRAME = 2448;
export const SECTOR = 2352;
/** A DVD's sector, which a CHD stores as it is. */
export const DVD_SECTOR = 2048;

/** Inflates `len` bytes and stops there: a crafted block could go on to fill the memory. */
async function inflateRaw(src: Uint8Array, len: number): Promise<Uint8Array> {
  const r = new Blob([src as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"))
    .getReader();
  const out = new Uint8Array(len);
  for (let at = 0; at < len;) {
    // optilint-disable-next-line await-in-loop -- the parts of one stream arrive in order
    const {done, value} = await r.read();
    if (done) throw new Error("CHD: short deflate hunk");
    out.set(value.subarray(0, len - at), at);
    at += value.length;
  }
  await r.cancel();
  return out;
}

type Codec = (src: Uint8Array, out: Uint8Array) => Promise<void> | void;
export const CODECS: Record<string, Codec> = {
  zlib: async (s, o) => o.set(await inflateRaw(s, o.length)),
  lzma: (s, o) => lzmaDecode(s, o),
  huff: huffDecode,
  flac: (s, o) => {
    // the first byte gives the byte order of the samples
    if (s[0] !== 0x4c && s[0] !== 0x42) throw new Error("CHD: bad FLAC hunk");
    flacDecodeStereo(s.subarray(1), o, s[0] === 0x4c);
  },
  cdzl: (s, o) => cdCodec(s, o, async (b, n) => inflateRaw(b, n)),
  cdlz: (s, o) =>
    cdCodec(s, o, async (b, n) => {
      const d = new Uint8Array(n);
      await lzmaDecode(b, d);
      return d;
    }),
  cdfl: async (s, o) => {
    const frames = o.length / FRAME;
    const pcm = new Uint8Array(frames * SECTOR);
    const end = flacDecodeStereo(s, pcm);
    for (let f = 0; f < frames; f++) o.set(pcm.subarray(f * SECTOR, (f + 1) * SECTOR), f * FRAME);
    await putSubcode(s.subarray(end), o);
  },
};

const same = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && a.every((x, i) => x === b[i]);
let lastSub: {src: Uint8Array; data: Uint8Array} = {
  src: new Uint8Array(0),
  data: new Uint8Array(0),
};

/** Puts each frame's 96 subcode bytes after its sector: only the block's checksum needs them. */
async function putSubcode(src: Uint8Array, out: Uint8Array): Promise<void> {
  const frames = out.length / FRAME;
  const size = frames * (FRAME - SECTOR);
  // Most discs have empty subcode, so nearly every block repeats the last one's bytes.
  let sub = lastSub;
  if (sub.data.length !== size || !same(sub.src, src))
    lastSub = sub = {src: src.slice(), data: await inflateRaw(src, size)};
  for (let f = 0; f < frames; f++)
    out.set(
      sub.data.subarray(f * (FRAME - SECTOR), (f + 1) * (FRAME - SECTOR)),
      f * FRAME + SECTOR,
    );
}

/** CD codecs: ECC flags, base length, sector data, then subcode. */
async function cdCodec(
  src: Uint8Array,
  out: Uint8Array,
  base: (b: Uint8Array, n: number) => Promise<Uint8Array>,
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
  await putSubcode(src.subarray(head + len), out);
}

export interface Decoded {
  data: Uint8Array;
  /** The data does not match its checksum; what could not be decoded is zeros. */
  damaged: boolean;
}
export const checked = (data: Uint8Array, crc?: number): Decoded => ({
  data,
  damaged: crc !== undefined && crc16(data) !== crc,
});

/** Decodes one compressed hunk of `size` bytes and compares it with its checksum. */
export async function decodeHunk(
  codec: string,
  src: Uint8Array,
  size: number,
  crc?: number,
): Promise<Decoded> {
  if (codec === "lzma" || codec === "cdlz") await lzmaReady();
  const data = new Uint8Array(size);
  try {
    await CODECS[codec](src, data);
  } catch {
    return {data, damaged: true};
  }
  return checked(data, crc);
}
