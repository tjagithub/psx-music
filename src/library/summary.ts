import {isCd} from "@psx/scan/cdda";
import type {Library} from "./library";

/** What a scan found, in one line. */
export function scanSummary(lib: Pick<Library, "songs" | "banks" | "vags" | "tracks">): string {
  const n = lib.songs.length;
  const cd = lib.tracks.filter(isCd).length;
  const xa = lib.tracks.filter((t) => t.xa).length;
  const exst = lib.tracks.filter((t) => t.exst).length;
  const vox = lib.tracks.length - cd - xa - exst;
  const cdNote =
    (cd ? ", " + cd + " CD tracks" : "")
    + (xa ? ", " + xa + " XA streams" : "")
    + (vox ? ", " + vox + " voice clips" : "")
    + (exst ? ", " + exst + " streams" : "");
  return n || lib.banks.length > 0 || cdNote
    ? n + " songs, " + lib.banks.length + " banks, " + lib.vags.length + " samples" + cdNote
    : "No SEQ/VAB data found";
}
