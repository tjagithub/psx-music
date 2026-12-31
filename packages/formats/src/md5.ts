const SHIFTS = [
  [7, 12, 17, 22],
  [5, 9, 14, 20],
  [4, 11, 16, 23],
  [6, 10, 15, 21],
];
const SINES = Array.from({length: 64}, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32));

/** The mixing function and the word it reads, for step i. */
function mix(i: number, b: number, c: number, d: number): [f: number, word: number] {
  if (i < 16) return [(b & c) | (~b & d), i];
  if (i < 32) return [(d & b) | (~d & c), (5 * i + 1) % 16];
  if (i < 48) return [b ^ c ^ d, (3 * i + 5) % 16];
  return [c ^ (b | ~d), (7 * i) % 16];
}

/** MD5 in hex of up to 55 bytes, which fit one block. Browsers have no MD5 of their own. */
export function md5Short(data: Uint8Array): string {
  if (data.length > 55) throw new RangeError("md5Short takes up to 55 bytes");
  const block = new Uint8Array(64);
  block.set(data);
  block[data.length] = 0x80;
  const view = new DataView(block.buffer);
  view.setUint32(56, data.length * 8, true);
  const start = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];
  let [a, b, c, d] = start;
  for (let i = 0; i < 64; i++) {
    const [f, word] = mix(i, b, c, d);
    const sum = (a + f + SINES[i] + view.getUint32(word * 4, true)) | 0;
    const by = SHIFTS[i >> 4][i % 4];
    [a, b, c, d] = [d, (b + ((sum << by) | (sum >>> (32 - by)))) | 0, b, c];
  }
  const out = new DataView(new ArrayBuffer(16));
  [a, b, c, d].forEach((v, i) => out.setUint32(i * 4, v + start[i], true));
  return [...new Uint8Array(out.buffer)].map((v) => v.toString(16).padStart(2, "0")).join("");
}
