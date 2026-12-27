import type {FoundTrack} from "@psx/scan/cdda";

export const plural = (n: number, one: string): string => n + " " + one + (n === 1 ? "" : "s");

/** What one track is called. */
export const nounOf = (t: Pick<FoundTrack, "noun">): string => t.noun ?? "CD track";

/** How many of each kind of track there are, by what one is called. */
export function tallyTracks(tracks: Pick<FoundTrack, "noun">[]): Map<string, number> {
  const by = new Map<string, number>();
  for (const t of tracks) by.set(nounOf(t), (by.get(nounOf(t)) ?? 0) + 1);
  return by;
}

const cdFacts = (t: FoundTrack): string[] => [
  "CD audio",
  "44.1 kHz 16-bit stereo",
  t.chd ? "from CHD" : "streamed from the image",
];

/** What a track is and where it comes from, for one line or a tooltip. */
export const factsOf = (t: FoundTrack): string[] => t.facts ?? cdFacts(t);

/** Whether the scan found lines for a track. */
export const hasLines = (t: Pick<FoundTrack, "cues" | "cuesAlt" | "langs"> | null): boolean =>
  !!(t?.cues?.length || t?.cuesAlt?.length || Object.values(t?.langs ?? {}).some((l) => l?.length));
