import type {Source} from "./sources";
import type {Found, Place, ScanCtx, ScanResult} from "./types";

export type DiscFile = {path: string; offset: number; size: number};

/** The files of a disc that can be game programs (the boot program and overlays). */
export const gamePrograms = (files: DiscFile[]): DiscFile[] =>
  files.filter((f) => /\.EXE(;1)?$|S[A-Z]{3}_\d{3}\.\d{2}/i.test(f.path) && f.size <= 1 << 21);

/** One scan's use of a finder: it gets each sweep hit in disc order, then may finish. */
export interface FinderRun {
  hit(off: number, sig: string): Promise<void>;
  finish?(): Promise<void> | void;
}

/** Support for one family of formats: the signatures it wants from the sweep and their parsers. */
export interface Finder {
  name: string;
  /** Raise when a fix changes what it finds: packs that hold its older results then warn. */
  version: number;
  /** Set when it changes what other finders found, so every scan counts as its work. */
  edits?: boolean;
  sigs: string[];
  start(src: Source, ctx: ScanCtx, out: ScanResult): FinderRun;
}

/** The fields every found item shares; a family's own fields go in `extra`. */
export const found = (p: Place, extra: Partial<Found>, origin: string, offset: number) => ({
  name: p.name,
  origin,
  offset,
  file: p.file,
  inner: p.inner,
  entry: p.entry,
  format: "",
  family: "sony",
  ...extra,
});

export function fnv(d: Uint8Array): number {
  let h = 0x811c9dc5;
  // by index: iterating a typed array is several times slower
  for (let i = 0; i < d.length; i++) h = Math.imul(h ^ d[i], 0x1000193);
  return h >>> 0;
}
