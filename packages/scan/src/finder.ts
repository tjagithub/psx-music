import type {Source} from "./sources";
import type {Found, Place, ScanCtx, ScanResult} from "./types";

/** One scan's use of a finder: it gets each sweep hit in disc order, then may finish. */
export interface FinderRun {
  hit(off: number, sig: string): Promise<void>;
  finish?(): Promise<void> | void;
}

/** Support for one family of formats: the signatures it wants from the sweep and their parsers. */
export interface Finder {
  name: string;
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
  for (const x of d) h = Math.imul(h ^ x, 0x1000193);
  return h >>> 0;
}
