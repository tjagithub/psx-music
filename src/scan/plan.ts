import {cueTracks, type FoundTrack} from "@psx/scan/cdda";
import type {FoundBank, FoundSeq, FoundVag} from "@psx/scan/scanner";

/** Files this large are disc images, and each is a job of its own. */
const DISC = 16 << 20;
const SKIP = /\.(cue|txt|nfo|sbi|ccd|sub|m3u|jpg|png|vb)$/i;
/** Hidden files (.DS_Store, and the ._ twins macOS writes on other drives) and Windows' own. */
const SYSTEM = /^(\.|thumbs\.db$|desktop\.ini$)/i;

export interface ScanItem {
  /** Index into the job's files. */
  file: number;
  /** CD audio tracks from the file's cue sheet. */
  cd: FoundTrack[];
}
export interface ScanJob {
  t: "scan";
  /** Everything opened together: loose files look here for their other halves. */
  files: File[];
  items: ScanItem[];
  glyphs?: Record<string, string>;
}
export type ScanRequest = ScanJob | {t: "pcm"; track: FoundTrack};

export interface FileFound {
  t: "file";
  file: string;
  kind: string;
  banks: FoundBank[];
  seqs: FoundSeq[];
  vags: FoundVag[];
  tracks?: FoundTrack[];
  tags?: Record<string, string>;
  error?: string;
  warning?: string;
  /** Set when another source from the same file follows, as in a pack. */
  more?: boolean;
}
export type ScanEvent = {t: "progress"; file: string; frac: number} | FileFound;

export const nothing = () => ({banks: [], seqs: [], vags: []});

/** Audio tracks from the cue sheets, keyed by the image holding each disc's first track. */
async function readCues(
  files: File[],
): Promise<{byOrigin: Map<File | null, FoundTrack[]>; audioOnly: Set<File>}> {
  const byOrigin = new Map<File | null, FoundTrack[]>();
  const audioOnly = new Set<File>();
  for (const cue of files.filter((f) => /\.cue$/i.test(f.name) && f.size < 1 << 20)) {
    // optilint-disable-next-line await-in-loop -- cue sheets are tiny
    const r = cueTracks(await cue.text(), cue, files);
    for (const f of r.audioOnly) if (f !== r.origin) audioOnly.add(f);
    const key = r.origin && !r.audioOnly.includes(r.origin) ? r.origin : null;
    byOrigin.set(key, [...(byOrigin.get(key) ?? []), ...r.tracks]);
  }
  return {byOrigin, audioOnly};
}

/** A job per disc and one per run of small files between them, plus the audio-only discs' tracks. */
export async function planScan(
  files: File[],
  glyphs?: Record<string, string>,
): Promise<{jobs: ScanJob[]; loose: FileFound | null}> {
  const {byOrigin, audioOnly} = await readCues(files);
  const jobs: ScanJob[] = [];
  let small: ScanItem[] | null = null;
  for (const [i, f] of files.entries()) {
    if (SKIP.test(f.name) || SYSTEM.test(f.name) || audioOnly.has(f)) continue;
    const item = {file: i, cd: byOrigin.get(f) ?? []};
    if (small && f.size < DISC) {
      small.push(item);
      continue;
    }
    const items = [item];
    jobs.push({t: "scan", files, items, glyphs});
    small = f.size < DISC ? items : null;
  }
  const tracks = byOrigin.get(null) ?? [];
  const loose: FileFound | null =
    tracks.length > 0
      ? {t: "file", file: tracks[0].origin, kind: "CD audio (cue sheet)", ...nothing(), tracks}
      : null;
  return {jobs, loose};
}
