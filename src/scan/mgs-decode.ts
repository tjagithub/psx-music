import {decodeDpcm} from "@psx/formats/mgs2";
import type {VoxAudio} from "@psx/scan/cdda";
import {decodeBlock} from "@psx/spu/adpcm";

/** Blocks of nothing but 0x77 nibbles end most clips: a marker, not sound (it decodes to a spike). */
const marker = (u: Uint8Array, o: number): boolean => {
  for (let i = 2; i < 16; i++) if (u[o + i] !== 0x77) return false;
  return !u[o];
};

/** Writes a block into channel ch from frame `from`, dropping what overruns; returns the next frame. */
function putBlock(
  blk: Int16Array,
  out: Int16Array,
  from: number,
  ch: number,
  channels: number,
): number {
  let frame = from;
  for (const v of blk) {
    const i = frame++ * 2;
    if (i + 1 >= out.length) continue;
    out[i + ch] = v;
    if (channels === 1) out[i + 1] = v;
  }
  return frame;
}

/** 16-bit LE stereo PCM of an MGS clip; mono clips play on both sides. */
export function decodeMgs(channels: number, parts: Uint8Array[]): Uint8Array {
  const blocks = parts.reduce((n, u) => n + (u.length >> 4), 0) / channels;
  const out = new Int16Array(Math.floor(blocks) * 28 * 2);
  const hist = [new Int32Array(2), new Int32Array(2)];
  const blk = new Int16Array(28);
  const at = [0, 0];
  for (const u of parts) {
    const half = channels === 2 ? u.length >> 1 : u.length;
    for (let ch = 0; ch < channels; ch++)
      for (let o = ch * half; o + 16 <= (ch + 1) * half; o += 16) {
        if (marker(u, o)) continue;
        decodeBlock(u, o, blk, hist[ch]);
        at[ch] = putBlock(blk, out, at[ch], ch, channels);
      }
  }
  // optilint-disable-next-line typed-array-subarray -- a copy: callers read .buffer, which must hold only the clip
  return new Uint8Array(out.slice(0, Math.max(...at) * 2).buffer);
}

/** 16-bit LE stereo PCM of a clip as readVox gives it. */
export const decodeVox = (v: VoxAudio): Uint8Array =>
  v.dpcm ? new Uint8Array(decodeDpcm(v.channels, v.parts).buffer) : decodeMgs(v.channels, v.parts);
