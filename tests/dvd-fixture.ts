import {encodeAdpcm, makeDisc, sine} from "./fixtures";

export const DVD_FIXTURE = new URL("./data/tiny-dvd.chd", import.meta.url).pathname;

const u32 = (...v: number[]) => [...new Uint8Array(new Uint32Array(v).buffer)];
const pad = (d: number[], to: number) => [...d, ...Array((to - (d.length % to)) % to).fill(0)];
const chunk = (type: number, body: number[]) => {
  const b = pad(body, 16);
  return [...u32(type, b.length + 16, 0, 0), ...b];
};

/** The DVD tests/data/tiny-dvd.chd was made from: a voice clip, and files that suit each codec. */
export function dvdImage(): Uint8Array {
  const adpcm = [...encodeAdpcm(sine(28 * 64, 56), true)];
  const head = [0, 0, adpcm.length >> 8, adpcm.length & 255, 0, 0x7f, 0xac, 0x44, 1, 0, 0, 0];
  const clip = [...chunk(16, []), ...chunk(1, head), ...chunk(1, adpcm), ...chunk(0xf0, [])];
  // few byte values in no order: Huffman codes beat the rest
  let seed = 1;
  const skewed = Uint8Array.from({length: 32768}, () => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return Math.clz32(seed) * 7;
  });
  const wave = new Int16Array(32768).map((_, i) => 9000 * Math.sin(i / (i % 2 ? 70 : 110)));
  const text = new TextEncoder().encode(
    Array.from({length: 3000}, (_, i) => "line " + ((i * 7919) % 1000)).join("\n"),
  );
  const raw = makeDisc({
    "VOX.DAT": new Uint8Array(pad([...pad(clip, 2048), ...clip], 2048)),
    "NOISE.BIN": skewed,
    "WAVE.BIN": new Uint8Array(wave.buffer),
    "TEXT.BIN": text,
  });
  const out = new Uint8Array((raw.length / 2352) * 2048);
  for (let s = 0; s * 2352 < raw.length; s++)
    out.set(raw.subarray(s * 2352 + 24, s * 2352 + 24 + 2048), s * 2048);
  return out;
}
