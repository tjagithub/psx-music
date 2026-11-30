import {rebuildSector} from "../src/formats/cd-ecc";
import {encodeAdpcm, makeDisc, makeSeq, makeVab, sine} from "./fixtures";

export const CHD_FIXTURE = new URL("./data/tiny.chd", import.meta.url).pathname;

/**
 * The two tracks tests/data/tiny.chd was made from: Mode 2 data with P/Q parity, then 16-bit LE
 * stereo audio.
 */
export function chdTracks(): {data: Uint8Array; audio: Uint8Array} {
  const vab = makeVab({5: [{vag: 1}]}, [encodeAdpcm(sine(28 * 120, 56), true)]);
  const seq = makeSeq([
    0x00, 0xc0, 5, 0x00, 0x90, 60, 100, 0x83, 0x60, 0x80, 60, 0, 0x00, 0xff, 0x2f,
  ]);
  const data = makeDisc({"BGM.VAB": vab, "BGM.SEQ": seq});
  for (let o = 0; o < data.length; o += 2352) rebuildSector(data, o);
  const frames = 30;
  const audio = new Uint8Array(frames * 2352);
  const v = new DataView(audio.buffer);
  const n = audio.length / 4;
  for (let i = 0; i < n; i++) {
    v.setInt16(i * 4, Math.round(9000 * Math.sin(i / 7)), true);
    v.setInt16(i * 4 + 2, Math.round(7000 * Math.sin(i / 11)), true);
  }
  return {data, audio};
}
