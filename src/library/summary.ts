import type {Library} from "./library";
import {plural, tallyTracks} from "./tracks";

/** What a scan found, in one line. */
export function scanSummary(lib: Pick<Library, "songs" | "banks" | "vags" | "tracks">): string {
  const n = lib.songs.length;
  const tracks = [...tallyTracks(lib.tracks)].map(([noun, k]) => ", " + plural(k, noun)).join("");
  return n || lib.banks.length > 0 || tracks
    ? n + " songs, " + lib.banks.length + " banks, " + lib.vags.length + " samples" + tracks
    : "No SEQ/VAB data found";
}
