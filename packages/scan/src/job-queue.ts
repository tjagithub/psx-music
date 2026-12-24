/** Workers alive at once: at most half the cores, so the rest of the machine keeps running. */
export const workerCap = (cores: number, most = 4): number =>
  Math.max(1, Math.min(most, Math.floor(cores / 2)));

export type ToWorker<Req> = {t: "start"; id: number; req: Req} | {t: "cancel"; id: number};
export type FromWorker =
  | {t: "event"; id: number; data: unknown}
  | {t: "done"; id: number; data: unknown}
  | {t: "failed"; id: number; error: string};

export interface QueueOptions {
  spawn: () => Worker;
  workers: number;
  /** How many jobs of a kind run at once; a kind not listed has no limit. */
  limits?: Record<string, number>;
  /** How long a cancelled job may take to stop before its worker is replaced. */
  graceMs?: number;
}
export interface JobOptions<Ev> {
  kind: string;
  signal?: AbortSignal;
  onEvent?: (e: Ev) => void;
}

interface Entry<Req> {
  id: number;
  req: Req;
  kind: string;
  event: (data: unknown) => void;
  done: (data: unknown) => void;
  fail: (err: unknown) => void;
  cancelled: boolean;
  grace?: ReturnType<typeof setTimeout>;
}
interface Slot<Req> {
  w: Worker;
  jobs: Map<number, Entry<Req>>;
}

/** Runs jobs on a few workers in order; a job whose worker is replaced repeats its events. */
export class JobQueue<Req> {
  private waiting: Entry<Req>[] = [];
  private slots: Slot<Req>[] = [];
  private nextId = 0;

  constructor(private readonly o: QueueOptions) {}

  run<Res, Ev = never>(req: Req, {kind, signal, onEvent}: JobOptions<Ev>): Promise<Res> {
    return new Promise<Res>((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason);
      const cancel = () => this.cancel(e, signal?.reason);
      const e: Entry<Req> = {
        id: ++this.nextId,
        req,
        kind,
        cancelled: false,
        event: (data) => onEvent?.(data as Ev),
        done: (data) => {
          signal?.removeEventListener("abort", cancel);
          resolve(data as Res);
        },
        fail: (err) => {
          signal?.removeEventListener("abort", cancel);
          reject(err);
        },
      };
      signal?.addEventListener("abort", cancel);
      this.waiting.push(e);
      this.pump();
    });
  }

  /** Moves a waiting job to the front. */
  first(req: Req): void {
    const e = this.waiting.find((x) => x.req === req);
    if (e) this.waiting = [e, ...this.waiting.filter((x) => x !== e)];
  }

  private pump(): void {
    const queued = this.waiting;
    this.waiting = [];
    this.waiting = [...queued.filter((e) => !this.start(e)), ...this.waiting];
  }

  /** False when the job must wait. A cancelled job counts until its worker lets go of it. */
  private start(e: Entry<Req>): boolean {
    const running = this.slots.flatMap((s) => [...s.jobs.values()]);
    const limit = this.o.limits?.[e.kind] ?? Infinity;
    if (running.filter((r) => r.kind === e.kind).length >= limit) return false;
    const s = this.freeSlot();
    s.jobs.set(e.id, e);
    try {
      this.send(s, {t: "start", id: e.id, req: e.req});
    } catch (err) {
      s.jobs.delete(e.id);
      e.fail(err);
    }
    return true;
  }

  /** An idle worker, else a new one, else the one with the fewest jobs. */
  private freeSlot(): Slot<Req> {
    const [least] = [...this.slots].sort((a, b) => a.jobs.size - b.jobs.size);
    if (least && (least.jobs.size === 0 || this.slots.length >= this.o.workers)) return least;
    const s: Slot<Req> = {w: this.o.spawn(), jobs: new Map()};
    s.w.onmessage = (m: MessageEvent<FromWorker>) => this.receive(s, m.data);
    s.w.onerror = (err) => {
      this.drop(s);
      for (const e of s.jobs.values()) e.fail(new Error("Worker failed: " + err.message));
      this.pump();
    };
    this.slots.push(s);
    return s;
  }

  private send(s: Slot<Req>, m: ToWorker<Req>): void {
    s.w.postMessage(m);
  }

  private receive(s: Slot<Req>, m: FromWorker): void {
    const e = s.jobs.get(m.id);
    if (!e) return;
    if (m.t === "event") {
      if (!e.cancelled) e.event(m.data);
      return;
    }
    s.jobs.delete(e.id);
    clearTimeout(e.grace);
    if (m.t === "done") e.done(m.data);
    else e.fail(new Error(m.error));
    this.pump();
  }

  private cancel(e: Entry<Req>, reason: unknown): void {
    e.cancelled = true;
    e.fail(reason);
    this.waiting = this.waiting.filter((x) => x !== e);
    const s = this.slots.find((x) => x.jobs.has(e.id));
    if (!s) return;
    this.send(s, {t: "cancel", id: e.id});
    e.grace = setTimeout(() => this.replace(s), this.o.graceMs ?? 1000);
  }

  /** Stops a worker that does not answer; its other jobs go back to the front of the queue. */
  private replace(s: Slot<Req>): void {
    this.drop(s);
    this.waiting.unshift(...[...s.jobs.values()].filter((e) => !e.cancelled));
    this.pump();
  }

  private drop(s: Slot<Req>): void {
    s.w.terminate();
    this.slots = this.slots.filter((x) => x !== s);
    for (const e of s.jobs.values()) clearTimeout(e.grace);
  }
}
