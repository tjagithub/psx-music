import type {FoundTrack} from "@psx/scan/cdda";
import {JobQueue} from "@psx/scan/job-queue";
import {nothing, planScan, type ScanEvent, type ScanRequest} from "./plan";
import ScanWorker from "./worker.ts?worker";

/** The app's scan queue: one disc at a time, with track decodes let through between its reads. */
export class ScanClient {
  private readonly queue = new JobQueue<ScanRequest>({
    spawn: () => new ScanWorker(),
    workers: 1,
    limits: {scan: 1},
  });

  /** 16-bit LE stereo PCM of a CD, XA or voice track. */
  pcm(track: FoundTrack): Promise<Uint8Array> {
    return this.queue.run<Uint8Array>({t: "pcm", track}, {kind: "pcm"});
  }

  /** Scans files, disc by disc; one that fails is reported and the rest go on. */
  async scan(
    files: File[],
    glyphs: Record<string, string> | undefined,
    onEvent: (e: ScanEvent) => void,
    signal: AbortSignal,
  ): Promise<void> {
    const {jobs, loose} = await planScan(files, glyphs);
    await Promise.all(
      jobs.map(async (job) => {
        try {
          await this.queue.run<void, ScanEvent>(job, {kind: "scan", signal, onEvent});
        } catch (err) {
          if (signal.aborted) throw err;
          const file = files[job.items[0].file].name;
          onEvent({t: "file", file, kind: "error", ...nothing(), error: String(err)});
        }
      }),
    );
    if (loose) onEvent(loose);
  }
}
