import {cueTracks, type FoundTrack, readPcm} from "@psx/scan/cdda";
import {guessTracks} from "@psx/scan/cd-guess";
import {readXa} from "@psx/scan/xa-scan";
import {readVox} from "@psx/scan/mgs-voice";
import {decodeMgs} from "./mgs-decode";
import {useHunkPool} from "@psx/scan/chd";
import {hunkPool} from "@psx/scan/chd-pool";
import ChdWorker from "./chd-worker.ts?worker";
import {scanFile} from "@psx/scan/files";
import {namesFromJson} from "@psx/formats/mgs-font";
import type {FoundBank, FoundSeq, FoundVag} from "@psx/scan/scanner";

export type ScanRequest = {t: "scan"; files: File[]} | {t: "pcm"; id: number; track: FoundTrack};
export type ScanReply =
  | {t: "progress"; file: string; index: number; count: number; frac: number}
  | {
      t: "file";
      file: string;
      kind: string;
      banks: FoundBank[];
      seqs: FoundSeq[];
      vags: FoundVag[];
      tracks?: FoundTrack[];
      tags?: Record<string, string>;
      error?: string;
    }
  | {t: "done"}
  | {t: "pcm"; id: number; pcm?: Uint8Array; error?: string};

if (typeof Worker !== "undefined")
  useHunkPool(hunkPool(() => new ChdWorker(), Math.min(8, navigator.hardwareConcurrency || 4)));

const post = (m: ScanReply, transfer: Transferable[] = []) =>
  (self as unknown as Worker).postMessage(m, transfer);
const empty = {banks: [], seqs: [], vags: []};

/** The glyph names table if the user built one (scripts/tools/mgs-glyphs.ts). */
async function loadGlyphs() {
  try {
    const r = await fetch("./mgs-glyphs.local.json");
    return r.ok ? namesFromJson((await r.json()) as Record<string, string>) : undefined;
  } catch {
    return undefined;
  }
}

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

/** A file's tracks: the cue sheet's or the scan's CD audio, else guessed, then its streams. */
async function tracksOf(
  r: Awaited<ReturnType<typeof scanFile>>,
  f: File,
  cd: FoundTrack[],
): Promise<FoundTrack[]> {
  const xa = (r.tracks ?? []).filter((t) => t.xa || t.vox);
  const cdda = (r.tracks ?? []).filter((t) => !t.xa && !t.vox);
  const red = cd.length
    ? cd
    : cdda.length || r.format !== "bin"
      ? cdda
      : await guessTracks(f, f.name);
  return [...red, ...xa];
}

async function scan(files: File[]): Promise<void> {
  const skip = /\.(cue|txt|nfo|sbi|ccd|sub|m3u|jpg|png)$/i;
  const {byOrigin, audioOnly} = await readCues(files);
  const glyphs = await loadGlyphs();
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    if (skip.test(f.name) || /\.vb$/i.test(f.name) || audioOnly.has(f)) continue;
    const cd = byOrigin.get(f) ?? [];
    try {
      // optilint-disable-next-line await-in-loop -- one file at a time keeps memory bounded
      const r = await scanFile(
        f,
        files,
        (frac) => post({t: "progress", file: f.name, index: i, count: files.length, frac}),
        glyphs,
      );
      const transfer = [
        ...r.banks.map((b) => b.vb.buffer),
        ...r.vags.map((v) => v.data.buffer),
      ] as ArrayBuffer[];
      const tracks = await tracksOf(r, f, cd);
      post(
        {
          t: "file",
          file: f.name,
          kind: r.kind,
          banks: r.banks,
          seqs: r.seqs,
          vags: r.vags,
          tracks,
          tags: r.tags,
        },
        transfer,
      );
    } catch (err) {
      post({t: "file", file: f.name, kind: "error", ...empty, tracks: cd, error: String(err)});
    }
  }
  const loose = byOrigin.get(null);
  if (loose?.length)
    post({
      t: "file",
      file: loose[0].origin,
      kind: "CD audio (cue sheet)",
      ...empty,
      tracks: loose,
    });
  post({t: "done"});
}

self.onmessage = async (e: MessageEvent<ScanRequest>) => {
  const m = e.data;
  if (m.t === "scan") return scan(m.files);
  try {
    const pcm = m.track.vox
      ? await readVox(m.track).then((v) => decodeMgs(v.channels, v.parts))
      : m.track.xa
        ? await readXa(m.track)
        : await readPcm(m.track);
    post({t: "pcm", id: m.id, pcm}, [pcm.buffer as ArrayBuffer]);
  } catch (err) {
    post({t: "pcm", id: m.id, error: String(err)});
  }
};
