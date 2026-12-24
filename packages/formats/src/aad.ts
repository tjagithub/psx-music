// Crystal Dynamics "AAD" sound banks (Legacy of Kain: Soul Reaver): a DNSa block holds programs, tones
// and sequences, a PMSa block the ADPCM samples. See docs/crystal-aad.md.
import {u16, u32} from "@psx/disc/bytes";
import {makeTone, type Program, sampleSpans} from "./vab";

export const AAD_BANK = 0x61534e44; // "DNSa" as a little-endian u32
export const AAD_SAMPLES = 0x61534d50; // "PMSa"
const AAD_SEQ = 0x614d5351; // "QSMa"
const VERSION = 0x106;

/** One sequence of a bank: up to 16 tracks of MIDI events and driver commands. */
export interface AadSeq {
  /** Microseconds a quarter note. */
  tempo: number;
  ppqn: number;
  /** Start of each track in the bank's data. */
  tracks: number[];
}

export interface AadBank {
  d: Uint8Array;
  programs: (Program | null)[];
  /** By wave number + 1 (slot 0 empty, as in a VAB), in the sample block's data. */
  vagOffsets: number[];
  seqs: AadSeq[];
  /** Offsets from a track's start; every sequence uses the same table. */
  labels: number[];
}

/** The programs between `at` and the table of `toneCount` tones that follows them. */
function readPrograms(d: Uint8Array, at: number, toneAt: number, toneCount: number): Program[] {
  const count = (toneAt - at) / 8;
  return Array.from({length: count}, (_, i) => {
    const p = at + i * 8;
    const first = u16(d, p + 2);
    const size = Math.max(0, Math.min(u16(d, p), toneCount - first));
    const tones = Array.from({length: size}, (__, k) => {
      const t = toneAt + (first + k) * 16;
      return makeTone({
        prior: d[t],
        vol: d[t + 2],
        pan: d[t + 3],
        center: d[t + 4],
        shift: (d[t + 5] << 24) >> 24,
        min: d[t + 6],
        max: d[t + 7],
        mode: d[t + 8],
        pbmin: d[t + 9],
        pbmax: d[t + 9],
        adsr1: u16(d, t + 10),
        adsr2: u16(d, t + 12),
        vag: u16(d, t + 14) + 1,
        prog: i,
      });
    });
    // The driver never reads the program's pan.
    return {index: i, mvol: d[p + 4], prior: 0, mode: 0, mpan: 64, tones};
  });
}

function readSeq(d: Uint8Array, o: number): AadSeq | null {
  if (o + 16 > d.length || u32(d, o) !== AAD_SEQ || u16(d, o + 10) !== VERSION) return null;
  const n = u16(d, o + 12);
  if (!n || n > 16) return null;
  const tracks = Array.from({length: n}, (_, i) => o + u32(d, o + 16 + i * 4));
  return {tempo: u32(d, o + 4), ppqn: u16(d, o + 8), tracks};
}

/** Parses a DNSa block whose data starts at 0 in d. */
export function parseAad(d: Uint8Array): AadBank | null {
  if (d.length < 40 || u32(d, 0) !== AAD_BANK || u32(d, 8) !== VERSION) return null;
  const [head, , progs, tones, waves, seqs, labels] = [4, 8, 12, 16, 20, 24, 28].map((o) =>
    u32(d, o),
  );
  const toneAt = head + progs * 8;
  const waveAt = toneAt + tones * 16;
  const seqAt = waveAt + waves * 4;
  const labelAt = seqAt + seqs * 4;
  const base = labelAt + labels * 4;
  if (!progs || !waves || !seqs || base > d.length) return null;
  const list = Array.from({length: seqs}, (_, i) => readSeq(d, base + u32(d, seqAt + i * 4)));
  if (list.includes(null)) return null;
  return {
    d,
    programs: readPrograms(d, head, toneAt, tones),
    vagOffsets: [0, ...Array.from({length: waves}, (_, i) => u32(d, waveAt + i * 4))],
    seqs: list as AadSeq[],
    labels: Array.from({length: labels}, (_, i) => u32(d, labelAt + i * 4)),
  };
}

/** Sample sizes for a bank whose sample block holds `body` bytes. */
export const aadSizes = (b: AadBank, body: number): number[] => [
  0,
  ...sampleSpans(b.vagOffsets.slice(1), body),
];
