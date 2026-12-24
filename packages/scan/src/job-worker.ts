import type {FromWorker, ToWorker} from "./job-queue";

export interface JobContext {
  /** Aborted when the job is cancelled. */
  signal: AbortSignal;
  emit: (data: unknown, transfer?: Transferable[]) => void;
}
export interface JobOutput {
  data?: unknown;
  transfer?: Transferable[];
}

/** The worker side of a JobQueue: runs each job it is sent, several at once when asked. */
export function serveJobs<Req>(
  port: Pick<Worker, "postMessage" | "onmessage">,
  run: (req: Req, job: JobContext) => Promise<JobOutput>,
): void {
  const running = new Map<number, AbortController>();
  const post = (m: FromWorker, transfer: Transferable[] = []) => port.postMessage(m, transfer);
  port.onmessage = async ({data: m}: MessageEvent<ToWorker<Req>>) => {
    const {id} = m;
    if (m.t === "cancel") return running.get(id)?.abort();
    const c = new AbortController();
    running.set(id, c);
    try {
      const out = await run(m.req, {
        signal: c.signal,
        emit: (data, transfer) => post({t: "event", id, data}, transfer),
      });
      post({t: "done", id, data: out.data}, out.transfer);
    } catch (err) {
      post({t: "failed", id, error: err instanceof Error ? err.message : String(err)});
    } finally {
      running.delete(id);
    }
  };
}
