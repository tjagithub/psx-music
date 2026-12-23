// Konami (MGS) driver LFOs, from FoxdieTeam/mgs_reversing module/sound. Both add to the pitch in
// 1/256 semitones; one wave point is one driver update (448 samples).

/** The driver's vibrato table: the first half of the swing, then its negative. */
const VIBX = [
  0x00, 0x20, 0x38, 0x50, 0x68, 0x80, 0x90, 0xa0, 0xb0, 0xc0, 0xd0, 0xe0, 0xe8, 0xf0, 0xf0, 0xf8,
  0xff, 0xf8, 0xf4, 0xf0, 0xe8, 0xe0, 0xd0, 0xc0, 0xb0, 0xa0, 0x90, 0x80, 0x68, 0x50, 0x38, 0x20,
];
const RDM = [
  0x9f, 0x3c, 0xb2, 0x52, 0xaf, 0x45, 0xc7, 0x89, 0x10, 0x7f, 0xe0, 0x9d, 0xdc, 0x1f, 0x61, 0x16,
  0x39, 0xc9, 0x9c, 0xeb, 0x57, 0x08, 0x66, 0xf8, 0x5a, 0x24, 0xbf, 0x0e, 0x3e, 0x15, 0x4b, 0xdb,
  0xab, 0xf5, 0x31, 0x0c, 0x43, 0x02, 0x55, 0xde, 0x41, 0xda, 0xbd, 0xae, 0x19, 0xb0, 0x48, 0x57,
  0xba, 0xa3, 0x36, 0x0b, 0xf9, 0xdf, 0x17, 0xa8, 0x04, 0x0c, 0xe0, 0x91, 0x18, 0x5d, 0xdd, 0xd3,
  0x28, 0x8a, 0xf2, 0x11, 0x59, 0x6f, 0x06, 0x0a, 0x34, 0x2a, 0x79, 0xac, 0x5e, 0xa7, 0x83, 0xc6,
  0x39, 0xc1, 0xb4, 0x3a, 0x3f, 0xfe, 0x4f, 0xef, 0x1f, 0x00, 0x30, 0x99, 0x4c, 0x28, 0x83, 0xed,
  0x8a, 0x2f, 0x2c, 0x66, 0x3f, 0xd6, 0x6c, 0xb7, 0x49, 0x22, 0xbc, 0x65, 0xfa, 0xcf, 0x02, 0xb1,
  0x46, 0xf0, 0x9a, 0xd7, 0xe2, 0x0f, 0x11, 0xc5, 0x74, 0xf6, 0x7a, 0x2c, 0x8f, 0xfb, 0x19, 0x6a,
  0xe5,
];
const MAX_POINTS = 40000;

/** Event values: a vibrato wave is KONAMI + cadence, a random one RANDOM + mask · 256 + speed. */
export const KONAMI = 0x100;
export const RANDOM = 1 << 24;

export type Fine = "vib" | "rdm";
export interface FineWave {
  pts: Int32Array;
  loop: number;
  fine: Fine;
}

/** The table steps and counter speed the driver picks for a cadence byte. */
function cadence(cad: number): [number, number] {
  if (cad < 0x20) return [1, cad << 3];
  if (cad < 0x40) return [2, cad << 2];
  if (cad < 0x80) return [4, cad << 1];
  return cad === 0xff ? [16, cad] : [8, cad];
}

/** One signed table value per driver update; it holds between table steps. */
export function vibWave(cad: number): FineWave {
  const [tc, speed] = cadence(cad);
  const pts: number[] = [];
  let [count, at, value] = [0, 0, 0];
  do {
    count += speed;
    if (count >= 0x100) {
      count &= 0xff;
      at = (at + tc) & 0x3f;
      value = at < 0x20 ? VIBX[at] : -VIBX[at & 0x1f];
    }
    pts.push(value);
  } while ((count || at) && pts.length < MAX_POINTS);
  return {pts: Int32Array.from(pts), loop: 0, fine: "vib"};
}

/** The masked table word the random LFO adds, held between its steps. */
export function rdmWave(speed: number, mask: number): FineWave {
  const pts: number[] = [];
  let [count, at, value, steps] = [0, 0, 0, 0];
  // one pass through the 128 table steps
  while (steps < 128 && pts.length < MAX_POINTS) {
    count += speed;
    if (count > 0x100) {
      count &= 0xff;
      at = (at + 1) & 0x7f;
      steps++;
      value = ((RDM[at + 1] << 8) + RDM[at]) & mask;
    }
    pts.push(value);
  }
  return {pts: Int32Array.from(pts), loop: 0, fine: "rdm"};
}

/** The pitch an LFO adds, in semitones: vibrato scales with its depth (the driver's vibd). */
export function fineSemis(l: {
  on: boolean;
  value: number;
  depth: number;
  wave: {fine?: Fine | "tick"};
}): number {
  const fine = l.wave.fine;
  if (!fine || !l.on || !l.value) return 0;
  if (fine === "rdm") return l.value / 256;
  if (fine === "tick") return (l.value >> 16) / 256;
  const v = Math.abs(l.value);
  const d = l.depth;
  const amp = d <= 0x7fff ? (((d >> 7) & 0xfe) * v) >> 8 : ((((d >> 8) & 0x7f) + 2) * v) >> 1;
  return (l.value < 0 ? -amp : amp) / 256;
}
