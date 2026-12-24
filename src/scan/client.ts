import type {FoundTrack} from "@psx/scan/cdda";
import {JobQueue} from "@psx/scan/job-queue";
import {nothing, planScan, type ScanEvent, type ScanJob, type ScanRequest} from "./plan";
import ScanWorker from "./worker.ts?worker";

/** A disc, or a run of small files, in the scan queue. */
export interface ScanTask {
  name: string;
  cancel(): void;
  /** Scans it next; no effect once it has started. */
  first(): void;
}
export interface ScanRow {
  progress(frac: number): void;
  end(s: "done" | "failed" | "cancelled", note?: string): void;
}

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

  /** Scans files, disc by disc; one that fails or is cancelled ends its own row only. */
  async scan(
    files: File[],
    glyphs: Record<string, string> | undefined,
    onEvent: (e: ScanEvent) => void,
    addRow: (t: ScanTask) => ScanRow,
  ): Promise<void> {
    const {jobs, loose} = await planScan(files, glyphs);
    await Promise.all(jobs.map((job) => this.scanJob(job, onEvent, addRow)));
    if (loose) onEvent(loose);
  }

  private async scanJob(
    job: ScanJob,
    onEvent: (e: ScanEvent) => void,
    addRow: (t: ScanTask) => ScanRow,
  ): Promise<void> {
    const c = new AbortController();
    const file = job.files[job.items[0].file].name;
    const n = job.items.length;
    const row = addRow({
      name: n > 1 ? file + " + " + (n - 1) + " more" : file,
      cancel: () => c.abort(),
      first: () => this.queue.first(job),
    });
    const errors: string[] = [];
    const warnings: string[] = [];
    let read = 0;
    const event = (e: ScanEvent) => {
      if (e.t === "file" && !e.more) read++;
      if (e.t === "file" && e.error) errors.push(e.file + ": " + e.error);
      if (e.t === "file" && e.warning) warnings.push(e.file + ": " + e.warning);
      row.progress((read + (e.t === "progress" ? e.frac : 0)) / n);
      onEvent(e);
    };
    try {
      await this.queue.run<void, ScanEvent>(job, {kind: "scan", signal: c.signal, onEvent: event});
    } catch (err) {
      if (c.signal.aborted) return row.end("cancelled");
      event({t: "file", file, kind: "error", ...nothing(), error: String(err)});
    }
    row.end(errors.length > 0 ? "failed" : "done", [...errors, ...warnings].join("\n"));
  }
}
