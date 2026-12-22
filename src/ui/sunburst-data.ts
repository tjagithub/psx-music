import type {TrackEntry} from "../library/library";

/** One clip of a chunk stream file, placed by its sectors from the start of the file. */
export interface Slice {
  at: number;
  end: number;
  /** Every track that plays it (a clip can sit in more than one call). */
  tracks: TrackEntry[];
}

export interface Layout {
  path: string;
  lba: number;
  sectors: number;
  slices: Slice[];
  /** Sets in file order. */
  sets: string[];
}

export const setOf = (s: Slice): string => s.tracks[0].part?.set ?? "(none)";
export const callOf = (s: Slice): string => s.tracks[0].part?.call ?? "";

/** The disc layout of the file the current clip is in: its clips by sector, grouped as scanned. */
export function buildLayout(all: TrackEntry[], cur: TrackEntry): Layout | undefined {
  const v = cur.vox;
  if (!v) return undefined;
  const by = new Map<number, Slice>();
  for (const t of all) {
    if (t.vox?.path !== v.path || t.origin !== cur.origin) continue;
    const s = by.get(t.vox.from);
    if (s) s.tracks.push(t);
    else by.set(t.vox.from, {at: t.vox.from, end: t.vox.to, tracks: [t]});
  }
  const lba = v.file?.lba ?? Math.min(...[...by.keys()]);
  const slices = [...by.values()]
    .map((s) => ({...s, at: s.at - lba, end: s.end - lba}))
    .sort((a, b) => a.at - b.at);
  const sectors = v.file?.sectors ?? slices[slices.length - 1].end;
  const sets = [...new Set(slices.map((s) => setOf(s)))];
  return {path: v.path, lba, sectors, slices, sets};
}

/** The slice a track plays. */
export const sliceOf = (l: Layout, t: TrackEntry): Slice | undefined =>
  l.slices.find((s) => s.tracks.includes(t));

/** The sector window around a slice: its n neighbours each side. */
export function around(l: Layout, s: Slice, n: number): [number, number] {
  const i = l.slices.indexOf(s);
  return [l.slices[Math.max(0, i - n)].at, l.slices[Math.min(l.slices.length - 1, i + n)].end];
}
