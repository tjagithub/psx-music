import type {ExstAudio} from "@psx/scan/exst-scan";
import {decodeBlock} from "@psx/spu/adpcm";

const SECTOR = 2048;
// The game's levels for four channels when its position value is 0 (SCPS_150.46 at 0x157D88).
// A higher value fades channels 1 and 2 down and channel 3 up.
const QUAD = [0.2, 1, 1, 0.3];

/** Adds one channel to both sides of `out`, at its levels. */
function addChannel(a: ExstAudio, ch: number, out: Float32Array): void {
  const turn = SECTOR / a.channels;
  const gain = a.channels === 4 ? QUAD[ch] : 1;
  const [left, right] = a.mix.map((side) => side[ch] * gain);
  const hist = new Int32Array(2);
  const blk = new Int16Array(28);
  let i = 0;
  for (let from = ch * turn; from + turn <= a.data.length; from += SECTOR)
    for (let o = from; o < from + turn; o += 16) {
      decodeBlock(a.data, o, blk, hist);
      for (const v of blk) {
        out[i++] += v * left;
        out[i++] += v * right;
      }
    }
}

/** 16-bit LE stereo PCM of a stream, faded at the end if it loops. */
export function decodeExst(a: ExstAudio): Uint8Array<ArrayBuffer> {
  const perSector = ((SECTOR / a.channels) >> 4) * 28;
  const frames = Math.floor(a.data.length / SECTOR) * perSector;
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
