import type {Chd} from "./chd";
import {FRAME} from "./chd-codecs";

const SHOWN = 3;

/** What a scan found damaged, naming the files hit; undefined when every block read was good. */
export function damageNote(
  chd: Chd,
  fileAt: (off: number) => {path: string} | null,
): string | undefined {
  const n = chd.damaged.size;
  if (n === 0) return undefined;
  const per = chd.hunkBytes / FRAME;
  const paths = new Set<string>();
  for (const hunk of chd.damaged)
    for (let f = hunk * per; f < (hunk + 1) * per; f++) {
      const path = fileAt((f - chd.dataTrack.start) * 2048)?.path;
      if (path) paths.add(path);
    }
  const names = [...paths].slice(0, SHOWN).join(", ");
  const more = paths.size > SHOWN ? " and " + (paths.size - SHOWN) + " more" : "";
  const where = names ? " in " + names + more : "";
  return n + " damaged block" + (n > 1 ? "s" : "") + where + ": some music may be missing or wrong";
}
