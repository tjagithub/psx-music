// CD-ROM sector sync and P/Q parity (ECMA-130), rebuilt for sectors whose CHD hunk dropped them.
const F = new Uint8Array(256);
const B = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  const j = ((i << 1) ^ (i & 0x80 ? 0x11d : 0)) & 0xff;
  F[i] = j;
  B[i ^ j] = i;
}

export const SYNC = Uint8Array.of(0, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 0);

function parity(
  s: Uint8Array,
  at: number,
  major: number,
  minor: number,
  mult: number,
  inc: number,
  dest: number,
): void {
  const size = major * minor;
  const mode2 = s[at + 15] === 2;
  for (let m = 0; m < major; m++) {
    let idx = (m >> 1) * mult + (m & 1);
    let a = 0;
    let b = 0;
    for (let k = 0; k < minor; k++) {
      const t = mode2 && idx < 4 ? 0 : s[at + 12 + idx];
      idx += inc;
      if (idx >= size) idx -= size;
      a ^= t;
      b ^= t;
      a = F[a];
    }
    a = B[F[a] ^ b];
    s[at + dest + m] = a;
    s[at + dest + m + major] = a ^ b;
  }
}

/** Writes the sync header and P/Q parity into the 2352-byte sector at `at`. */
export function rebuildSector(s: Uint8Array, at: number): void {
  s.set(SYNC, at);
  parity(s, at, 86, 24, 2, 86, 0x81c);
  parity(s, at, 52, 43, 86, 88, 0x8c8);
}
