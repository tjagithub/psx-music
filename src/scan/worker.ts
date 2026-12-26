import {type FoundTrack, isCd, readPcm} from "@psx/scan/cdda";
import {guessTracks} from "@psx/scan/cd-guess";
import {readExst} from "@psx/scan/exst-scan";
import {readXa} from "@psx/scan/xa-scan";
import {readVox} from "@psx/scan/mgs-voice";
import {browserManifests} from "./manifest-store";
import {decodeExst} from "./exst-decode";
import {decodeVox} from "./mgs-decode";
import {useHunkPool} from "@psx/scan/chd";
import {hunkPool} from "@psx/scan/chd-pool";
import ChdWorker from "./chd-worker.ts?worker";
import {scanFile} from "@psx/scan/files";
import {workerCap} from "@psx/scan/job-queue";
import {type JobContext, serveJobs} from "@psx/scan/job-worker";
import {type GlyphNames, namesFromJson} from "@psx/formats/mgs-font";
import {isPack, openPack} from "./pack";
import {
  type FileFound,
  nothing,
  type ScanEvent,
  type ScanItem,
  type ScanJob,
  type ScanRequest,
} from "./plan";

// This worker is one of the cap.
const decoders = workerCap(navigator.hardwareConcurrency || 4) - 1;
if (typeof Worker !== "undefined" && decoders > 0)
  useHunkPool(hunkPool(() => new ChdWorker(), decoders));

const manifests = browserManifests();

/** A file's tracks: the cue sheet's or the scan's CD audio, else guessed, then its streams. */
async function tracksOf(
  r: Awaited<ReturnType<typeof scanFile>>,
  f: File,
  cd: FoundTrack[],
): Promise<FoundTrack[]> {
  const streams = (r.tracks ?? []).filter((t) => !isCd(t));
  const cdda = (r.tracks ?? []).filter(isCd);
  const red =
    cd.length > 0
      ? cd
      : cdda.length > 0 || r.format !== "bin"
        ? cdda
        : await guessTracks(f, f.name);
  return [...red, ...streams];
}

/** The sample bodies, which are handed over instead of copied. */
const bodies = (r: Pick<FileFound, "banks" | "vags">): Transferable[] => [
  ...r.banks.map((b) => b.vb.buffer as ArrayBuffer),
  ...r.vags.map((v) => v.data.buffer as ArrayBuffer),
];

async function scanItem(
  {file, cd}: ScanItem,
  files: File[],
  glyphs: GlyphNames | undefined,
  {signal, emit}: JobContext,
): Promise<void> {
  const f = files[file];
  const send = (e: ScanEvent, transfer?: Transferable[]) => emit(e, transfer);
  try {
    if (isPack(f.name)) {
      const found = await openPack(f);
      signal.throwIfAborted();
      for (const e of found) send(e, bodies(e));
      return;
    }
    const r = await scanFile(
      f,
      files,
      (frac) => send({t: "progress", file: f.name, frac}),
      glyphs,
      manifests,
      signal,
    );
    const {kind, banks, seqs, vags, tags, warning} = r;
    const tracks = await tracksOf(r, f, cd);
    send({t: "file", file: f.name, kind, banks, seqs, vags, tracks, tags, warning}, bodies(r));
  } catch (err) {
    signal.throwIfAborted();
    send({t: "file", file: f.name, kind: "error", ...nothing(), tracks: cd, error: String(err)});
  }
}

async function scan(job: ScanJob, ctx: JobContext): Promise<void> {
  const glyphs = job.glyphs && namesFromJson(job.glyphs);
  for (const item of job.items) {
    ctx.signal.throwIfAborted();
    // optilint-disable-next-line await-in-loop -- one file at a time keeps memory bounded
    await scanItem(item, job.files, glyphs, ctx);
  }
}

const pcmOf = (t: FoundTrack): Promise<Uint8Array> => {
  if (t.vox) return readVox(t).then(decodeVox);
  if (t.exst) return readExst(t).then(decodeExst);
  return t.xa ? readXa(t) : readPcm(t);
};

serveJobs<ScanRequest>(self as unknown as Worker, async (req, ctx) => {
  if (req.t === "scan") {
    await scan(req, ctx);
    return {};
  }
  const data = await pcmOf(req.track);
  return {data, transfer: [data.buffer as ArrayBuffer]};
});
