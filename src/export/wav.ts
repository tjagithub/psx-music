import {RATE} from "@psx/spu/spu";
import {resample} from "./resample";

export type Bits = 16 | 24 | 32;

export interface ExportFormat {
  rate: number;
  /** 16. Or 24-bit PCM, or 32-bit float (which cannot clip). */
  bits: Bits;
  /** Stems are mixed down to one channel. */
  monoStems: boolean;
  /** Album exports go into a folder the user picks (Chrome, Edge) instead of zip downloads. */
  albumFolder?: boolean;
}

export const DEFAULT_FORMAT: ExportFormat = {rate: RATE, bits: 16, monoStems: false};

/** RIFF INFO tags such as INAM (title), IPRD (album) and ITRK (track number). */
export type WavInfo = Record<string, string>;

function infoChunk(info: WavInfo): Uint8Array {
  const items = Object.entries(info).map(
    ([id, s]) => [id, new TextEncoder().encode(s + "\0")] as const,
  );
  const size = 4 + items.reduce((n, [, b]) => n + 8 + b.length + (b.length & 1), 0);
  const out = new Uint8Array(8 + size);
  const v = new DataView(out.buffer);
  out.set(new TextEncoder().encode("LIST"), 0);
  v.setUint32(4, size, true);
  out.set(new TextEncoder().encode("INFO"), 8);
  let o = 12;
  for (const [id, b] of items) {
    out.set(new TextEncoder().encode(id), o);
    v.setUint32(o + 4, b.length, true);
    out.set(b, o + 8);
    o += 8 + b.length + (b.length & 1);
  }
  return out;
}

/**
 * WAV file, stereo when R is given: 16/24-bit PCM or 32-bit IEEE float, with optional INFO tags
 * after the data.
 */
export function encodeWavBytes(
  L: Float32Array,
  R: Float32Array | null,
  rate: number,
  bits: Bits = 16,
  info?: WavInfo,
): Uint8Array {
  const ch = R ? 2 : 1;
  const n = L.length;
  const bytes = bits / 8;
  const float = bits === 32;
  const head = float ? 58 : 44;
  const data = n * ch * bytes;
  const tags = info ? infoChunk(info) : new Uint8Array(0);
  const pad = tags.length > 0 ? data & 1 : 0;
  const buf = new ArrayBuffer(head + data + pad + tags.length);
  const v = new DataView(buf);
  const str = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  str(0, "RIFF");
  v.setUint32(4, buf.byteLength - 8, true);
  str(8, "WAVEfmt ");
  v.setUint32(16, float ? 18 : 16, true);
  v.setUint16(20, float ? 3 : 1, true);
  v.setUint16(22, ch, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * ch * bytes, true);
  v.setUint16(32, ch * bytes, true);
  v.setUint16(34, bits, true);
  if (float) {
    v.setUint16(36, 0, true);
    str(38, "fact");
    v.setUint32(42, 4, true);
    v.setUint32(46, n, true);
  }
  str(head - 8, "data");
  v.setUint32(head - 4, data, true);
  let o = head;
  const put = (x: number) => {
    if (float) v.setFloat32(o, x, true);
    else if (bits === 24) {
      const s = Math.max(-8388608, Math.min(8388607, Math.round(x * 8388607)));
      v.setUint8(o, s & 0xff);
      v.setUint8(o + 1, (s >> 8) & 0xff);
      v.setUint8(o + 2, (s >> 16) & 0xff);
    } else v.setInt16(o, Math.max(-32768, Math.min(32767, Math.round(x * 32767))), true);
    o += bytes;
  };
  for (let i = 0; i < n; i++) {
    put(L[i]);
    if (R) put(R[i]);
  }
  const out = new Uint8Array(buf);
  out.set(tags, head + data + pad);
  return out;
}

export function encodeWav(
  L: Float32Array,
  R: Float32Array | null,
  rate: number,
  bits: Bits = 16,
): Blob {
  return new Blob([encodeWavBytes(L, R, rate, bits) as BlobPart], {type: "audio/wav"});
}

/** Encodes an engine render (44.1 kHz stereo) in the chosen format; mono averages the two sides. */
export function encodeRender(
  L: Float32Array,
  R: Float32Array,
  f: ExportFormat,
  mono = false,
  info?: WavInfo,
): Uint8Array {
  let l = L;
  let r: Float32Array | null = R;
  if (mono) {
    l = new Float32Array(L.length);
    for (let i = 0; i < L.length; i++) l[i] = (L[i] + R[i]) / 2;
    r = null;
  }
  return encodeWavBytes(
    resample(l, RATE, f.rate),
    r && resample(r, RATE, f.rate),
    f.rate,
    f.bits,
    info,
  );
}

export function pcmToFloat(pcm: Int16Array): Float32Array {
  const f = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) f[i] = pcm[i] / 32768;
  return f;
}
