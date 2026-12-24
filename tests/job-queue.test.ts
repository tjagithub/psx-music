import {describe, expect, test} from "bun:test";
import {JobQueue, type QueueOptions, workerCap} from "@psx/scan/job-queue";
import {type JobContext, serveJobs} from "@psx/scan/job-worker";

type Run = (req: string, job: JobContext) => Promise<{data?: unknown}>;

/** A worker on this thread: messages arrive a tick later, and none after it is terminated. */
class FakeWorker {
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  dead = false;
  private port = {
    onmessage: null as ((e: MessageEvent) => void) | null,
    postMessage: (data: unknown) => this.later(() => this.onmessage?.({data} as MessageEvent)),
  };
  constructor(run: Run) {
    serveJobs(this.port as unknown as Worker, run);
  }
  postMessage(data: unknown): void {
    this.later(() => this.port.onmessage?.({data} as MessageEvent));
  }
  terminate(): void {
    this.dead = true;
  }
  private later(f: () => void): void {
    setTimeout(() => !this.dead && f());
  }
}

function setup(run: Run, o: Partial<QueueOptions> = {}) {
  const made: FakeWorker[] = [];
  const spawn = () => {
    made.push(new FakeWorker(run));
    return made.at(-1) as unknown as Worker;
  };
  return {made, queue: new JobQueue<string>({spawn, workers: 2, graceMs: 20, ...o})};
}
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
/** Ends when aborted. */
const untilAborted = (signal: AbortSignal) =>
  new Promise<never>((_, no) => signal.addEventListener("abort", () => no(signal.reason)));

test("the cap is half the cores, from 1 to 4", () => {
  expect([1, 2, 4, 8, 10, 32].map((n) => workerCap(n))).toEqual([1, 1, 2, 4, 4, 4]);
});

describe("job queue", () => {
  test("runs no more jobs of a kind than its limit, on no more workers than allowed", async () => {
    let now = 0;
    let most = 0;
    const {made, queue} = setup(
      async (req) => {
        most = Math.max(most, ++now);
        await tick();
        now--;
        return {data: req + "!"};
      },
      {limits: {scan: 2}},
    );
    const all = ["a", "b", "c", "d", "e"].map((r) => queue.run<string>(r, {kind: "scan"}));
    expect(await Promise.all(all)).toEqual(["a!", "b!", "c!", "d!", "e!"]);
    expect([most, made.length]).toEqual([2, 2]);
  });

  test("passes events on, and one failed job leaves the others alone", async () => {
    const {queue} = setup(async (req, {emit}) => {
      emit(req + " half");
      if (req === "bad") throw new Error("broken disc");
      return {data: req};
    });
    const seen: string[] = [];
    const opts = {kind: "scan", onEvent: (e: string) => seen.push(e)};
    const r = await Promise.allSettled([queue.run("bad", opts), queue.run("good", opts)]);
    expect(r[0]).toMatchObject({status: "rejected", reason: {message: "broken disc"}});
    expect(r[1]).toEqual({status: "fulfilled", value: "good"});
    expect(seen.sort()).toEqual(["bad half", "good half"]);
  });

  test("cancelling drops waiting jobs and frees the worker for the next", async () => {
    const ran: string[] = [];
    const {made, queue} = setup(
      async (req, {signal}) => {
        ran.push(req);
        return req === "next" ? {data: req} : untilAborted(signal);
      },
      {workers: 1, limits: {scan: 1}},
    );
    const c = new AbortController();
    const opts = {kind: "scan", signal: c.signal};
    const jobs = Promise.allSettled([queue.run("a", opts), queue.run("b", opts)]);
    const next = queue.run<string>("next", {kind: "scan"});
    await tick();
    c.abort();
    expect((await jobs).map((r) => r.status)).toEqual(["rejected", "rejected"]);
    expect(await next).toBe("next");
    expect(ran).toEqual(["a", "next"]);
    expect([made.length, made[0].dead]).toEqual([1, false]);
  });

  test("a job that ignores its cancel loses its worker, and that worker's other jobs run again", async () => {
    let tries = 0;
    const {made, queue} = setup(
      async (req) => {
        if (req === "stuck" || ++tries === 1) await new Promise(() => {});
        return {data: req};
      },
      {workers: 1},
    );
    const c = new AbortController();
    const stuck = queue.run("stuck", {kind: "scan", signal: c.signal}).catch(() => "cancelled");
    const other = queue.run<string>("other", {kind: "pcm"});
    await tick();
    c.abort();
    expect(await stuck).toBe("cancelled");
    expect(await other).toBe("other");
    expect(made.map((w) => w.dead)).toEqual([true, false]);
  });

  test("a waiting job can be moved to the front", async () => {
    const ran: string[] = [];
    const {queue} = setup(async (req) => (ran.push(req), {data: req}), {limits: {scan: 1}});
    const all = ["a", "b", "c"].map((r) => queue.run(r, {kind: "scan"}));
    queue.first("c");
    await Promise.all(all);
    expect(ran).toEqual(["a", "c", "b"]);
  });

  test("a crashed worker fails its jobs and the queue goes on", async () => {
    const {made, queue} = setup(
      async (req) => (req === "crash" ? new Promise(() => {}) : {data: req}),
      {workers: 1, limits: {scan: 1}},
    );
    const crash = queue.run("crash", {kind: "scan"}).catch((e: Error) => e.message);
    const after = queue.run<string>("after", {kind: "scan"});
    await tick();
    made[0].onerror?.({message: "out of memory"} as ErrorEvent);
    expect(await crash).toBe("Worker failed: out of memory");
    expect(await after).toBe("after");
  });
});
