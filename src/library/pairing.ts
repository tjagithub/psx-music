import {NOTE_ON, PROGRAM, type Sequence} from "@psx/formats/seq";
import type {Program} from "@psx/formats/vab";
import type {Role} from "./role";

/** Which notes each program plays in a sequence (programs default to 0 per channel). */
export function noteUsage(seq: Sequence): Map<number, Set<number>> {
  const progs = Array.from({length: 64}, () => 0);
  const use = new Map<number, Set<number>>();
  for (const e of seq.events) {
    if (e.kind === PROGRAM) progs[e.ch] = e.a;
    else if (e.kind === NOTE_ON) {
      const p = progs[e.ch];
      let s = use.get(p);
      if (!s) use.set(p, (s = new Set()));
      s.add(e.a);
    }
  }
  return use;
}

/** Fraction of distinct (program, note) pairs a bank can actually play. */
export function coverage(use: Map<number, Set<number>>, programs: (Program | null)[]): number {
  let total = 0;
  let hit = 0;
  for (const [p, notes] of use) {
    const prog = programs[p];
    for (const n of notes) {
      total++;
      if (prog?.tones.some((t) => n >= t.min && n <= t.max)) hit++;
    }
  }
  return total ? hit / total : 0;
}

export interface Placed {
  origin: string;
  /** Container file the item was found in (ISO path, PSF or loose file name). */
  file: string;
  offset: number;
  family: string;
  tag?: number;
  role?: Role;
}
export interface SongCand extends Placed {
  seq: Sequence;
}
export interface BankCand extends Placed {
  programs: (Program | null)[];
  fit: number;
}

const base = (p: string): string =>
  p
    .replace(/^.*[\\/]/, "")
    .replace(/\.[^.]*$/, "")
    .toUpperCase();
const dir = (p: string): string => p.replace(/[^\\/]*$/, "");
const top = (p: string): string => p.match(/^[^\\/]+(?=[\\/])/)?.[0] ?? "";
const sameFile = (a: Placed, b: Placed): boolean => a.origin === b.origin && a.file === b.file;
/** KDT1 songs also play on plain VABs (Silent Hill has no SD0n containers). */
/** Voice and effect banks seldom play a song that is not named for them too. */
const misuse = (s: Placed, b: Placed): number =>
  b.role === s.role ? 0 : b.role === "voice" ? 80 : 0;
export const fits = (s: Pick<Placed, "family">, b: Pick<Placed, "family">): boolean =>
  b.family === s.family || (s.family === "kdt" && b.family === "sony");

/** The bank before (dirn < 0) or after a song in its file, from banks in offset order. */
function neighbour(
  inFile: number[],
  banks: BankCand[],
  s: SongCand,
  dirn: number,
): number | undefined {
  return dirn < 0
    ? inFile.filter((j) => banks[j].offset < s.offset).at(-1)
    : inFile.find((j) => banks[j].offset > s.offset);
}

/** The side (-1 before, 1 after) whose neighbours fit a file's songs best; 0 if neither does. */
function bestSide(
  idx: number[],
  near: (i: number, dirn: number) => number | undefined,
  banks: BankCand[],
  use: Map<number, Set<number>>[],
): number {
  let best = 0;
  let bestMean = 0.6;
  for (const dirn of [-1, 1]) {
    const mean =
      idx.reduce((m, i) => {
        const j = near(i, dirn);
        return m + (j === undefined ? 0 : coverage(use[i], banks[j].programs));
      }, 0) / idx.length;
    if (mean > bestMean + 0.05) {
      best = dirn;
      bestMean = mean;
    }
  }
  return best;
}

/** How plausible a bank is for a song; laidOut marks the neighbour its archive's order gives. */
function score(
  s: SongCand,
  b: BankCand,
  use: Map<number, Set<number>>,
  home: string,
  laidOut: boolean,
): number {
  let sc = coverage(use, b.programs) * 100 - (1 - b.fit) * 40 - misuse(s, b);
  if (s.tag !== undefined && s.tag === b.tag) sc += 50;
  else if (home && b.origin === s.origin && top(b.file) !== home) sc -= 100;
  if (laidOut) sc += 30;
  if (b.origin === s.origin) {
    sc += 10 - Math.min(5, Math.abs(b.offset - s.offset) / (1 << 20));
    if (b.file === s.file) sc += 10;
    else if (dir(b.file) === dir(s.file)) sc += 5;
  }
  const sb = base(s.file);
  const bb = base(b.file);
  if (bb && sb === bb) sc += 40;
  else if (bb.length >= 2 && sb.startsWith(bb)) sc += 15;
  return sc;
}

/**
 * Archives keep a fixed order (VAB then SEQ, or the reverse): per container, finds the neighbour
 * that fits best.
 */
function layoutPicks(
  songs: SongCand[],
  banks: BankCand[],
  use: Map<number, Set<number>>[],
): Map<number, number> {
  const picks = new Map<number, number>();
  const groups = new Map<string, number[]>();
  songs.forEach((s, i) => {
    const k = s.origin + "\n" + s.file;
    groups.set(k, [...(groups.get(k) ?? []), i]);
  });
  for (const idx of groups.values()) {
    const s0 = songs[idx[0]];
    const inFile = banks
      .map((_, j) => j)
      .filter((j) => sameFile(banks[j], s0) && fits(s0, banks[j]));
    if (inFile.length === 0) continue;
    inFile.sort((a, b) => banks[a].offset - banks[b].offset);
    const near = (i: number, dirn: number) => neighbour(inFile, banks, songs[i], dirn);
    const best = bestSide(idx, near, banks, use);
    if (!best) continue;
    for (const i of idx) {
      const j = near(i, best);
      if (j !== undefined && coverage(use[i], banks[j].programs) > 0) picks.set(i, j);
    }
  }
  return picks;
}

/** Picks the most plausible bank for every song (-1 = none). */
export function pairAll(songs: SongCand[], banks: BankCand[]): number[] {
  const use = songs.map((s) => noteUsage(s.seq));
  const layout = layoutPicks(songs, banks, use);
  return songs.map((s, i) => {
    // A song keeps to its own disc; it borrows only when no bank there plays any of its notes.
    const own = banks.some(
      (b) => b.origin === s.origin && fits(s, b) && coverage(use[i], b.programs) > 0,
    );
    // Compilation discs keep each game in its own folder: stay inside it when it has a bank.
    const home =
      top(s.file)
      && banks.some((b) => b.origin === s.origin && top(b.file) === top(s.file) && fits(s, b))
        ? top(s.file)
        : "";
    let best = -1;
    let bestScore = -Infinity;
    banks.forEach((b, j) => {
      if (!fits(s, b) || (own && b.origin !== s.origin)) return;
      const sc = score(s, b, use[i], home, layout.get(i) === j);
      if (sc > bestScore) {
        bestScore = sc;
        best = j;
      }
    });
    return best;
  });
}
