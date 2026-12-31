import {u16} from "@psx/disc/bytes";
import type {ExstAudio} from "@psx/scan/exst-scan";
import {decodeBlock} from "@psx/spu/adpcm";

/** Flags of the frame that Sony's encoder puts after the end. */
const STOP = 7;
// The game's levels for four channels when its position value is 0 (SCPS_150.46 at 0x157D88).
// A higher value fades channels 1 and 2 down and channel 3 up.
const QUAD = [0.2, 1, 1, 0.3];

/** Decodes the 16 bytes at `o` into `blk`. */
function decodeUnit(a: ExstAudio, o: number, blk: Int16Array, hist: Int32Array): void {
  if (a.pcm) for (let k = 0; k < blk.length; k++) blk[k] = u16(a.data, o + k * 2);
  // the frame after a stream's last one only stops the voice
  else if (a.data[o + 1] === STOP) blk.fill(0);
  else decodeBlock(a.data, o, blk, hist);
}

/** Adds one channel to both sides of `out`, at its levels. */
function addChannel(a: ExstAudio, ch: number, out: Float32Array): void {
  const gain = a.channels === 4 ? QUAD[ch] : 1;
  const [left, right] = a.mix.map((side) => side[ch] * gain);
  const hist = new Int32Array(2);
  const blk = new Int16Array(a.pcm ? 8 : 28);
  let i = 0;
  const round = a.turn * a.channels;
  for (let at = 0; at < a.data.length; at += round) {
    // the channels share what is left for the last round
    const run = Math.min(a.turn, (a.data.length - at) / a.channels) & ~15;
    const from = at + ch * run;
    for (let o = from; o < from + run; o += 16) {
      decodeUnit(a, o, blk, hist);
      for (const v of blk) {
        out[i++] += v * left;
        out[i++] += v * right;
      }
    }
  }
}

/** 16-bit LE stereo PCM of a stream, faded at the end if it loops. */
export function decodeExst(a: ExstAudio): Uint8Array<ArrayBuffer> {
  const frames = Math.floor(a.data.length / a.channels / 16) * (a.pcm ? 8 : 28);
  const mixed = new Float32Array(frames * 2);
  for (let ch = 0; ch < a.channels; ch++) addChannel(a, ch, mixed);
  const out = new Int16Array(frames * 2);
  for (let i = 0; i < out.length; i++) {
    const left = frames - (i >> 1);
    const v = left < a.fade ? (mixed[i] * left) / a.fade : mixed[i];
    out[i] = Math.max(-32768, Math.min(32767, Math.round(v)));
  }
  return new Uint8Array(out.buffer);
}
