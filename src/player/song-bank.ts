import type {SongRegion} from "@psx/formats/seq";
import type {Tone} from "@psx/formats/vab";
import type {Bank} from "./types";

/** The bank with a song's own instruments added: each region copies a bank program's first tone. */
export function songBank(bank: Bank, instruments: Record<number, SongRegion[]>): Bank {
  const programs = bank.programs.slice();
  for (const [k, regions] of Object.entries(instruments)) {
    const tones: Tone[] = [];
    for (const r of regions) {
      const base = bank.programs[r.prog]?.tones[0];
      if (!base) continue;
      const {min, max, vol = base.vol, pan = base.pan} = r;
      const t: Tone = {...base, min, max, vol, pan, skip: r.skip};
      if (r.key !== undefined) t.center = base.center + r.min - r.key;
      if (r.reverb) t.mode |= 4;
      if (r.adsr) {
        const [ar, sr, sm, rr] = r.adsr;
        t.adsr1 = (base.adsr1 & ~0x7f00) | ((ar & 0x7f) << 8);
        t.adsr2 = ((sm & 7) << 13) | ((sr & 0x7f) << 6) | (base.adsr2 & 0x20) | (rr & 0x1f);
      }
      tones.push(t);
    }
    programs[+k] = {index: +k, mvol: 127, prior: 0, mode: 0, mpan: 64, tones};
  }
  return {...bank, programs};
}

/**
 * The bank program a note plays: a song-defined instrument resolves through the region holding the
 * note; -1 when none does.
 */
export function bankProgram(
  prog: number,
  note: number,
  instruments?: Record<number, SongRegion[]>,
): number {
  const rs = instruments?.[prog];
  return rs ? (rs.find((r) => note >= r.min && note <= r.max)?.prog ?? -1) : prog;
}

/** The bank programs a song's notes play. */
export function usedPrograms(
  notes: {prog: number; note: number}[],
  instruments?: Record<number, SongRegion[]>,
): Set<number> {
  const out = new Set(notes.map((n) => bankProgram(n.prog, n.note, instruments)));
  out.delete(-1);
  return out;
}

/**
 * Keys these songs play each bank program at; a song instrument's region maps its notes onto the
 * copied program's keys.
 */
export function playedKeys(
  songs: {notes: {prog: number; note: number}[]; instruments?: Record<number, SongRegion[]>}[],
): Map<number, number[]> {
  const out = new Map<number, number[]>();
  for (const s of songs) addKeys(out, s.notes, s.instruments);
  return out;
}

function addKeys(
  out: Map<number, number[]>,
  notes: {prog: number; note: number}[],
  instruments?: Record<number, SongRegion[]>,
): void {
  for (const n of notes) {
    const rs = instruments?.[n.prog];
    const r = rs?.find((x) => n.note >= x.min && n.note <= x.max);
    if (rs && !r) continue;
    const key = r?.key === undefined ? n.note : r.key + n.note - r.min;
    const prog = r ? r.prog : n.prog;
    const l = out.get(prog);
    if (l) l.push(key);
    else out.set(prog, [key]);
  }
}
