import type {HunkPool} from "./chd";

export interface HunkJob {
  id: number;
  codec: string;
  src: Uint8Array;
}
export interface HunkBatch {
  size: number;
  jobs: HunkJob[];
}
export type HunkReply = {id: number; data?: Uint8Array; error?: string};

interface Slot {
  w: Worker;
  ids: Set<number>;
}
type Waiter = [(d: Uint8Array) => void, (e: Error) => void];

/**
 * Spreads hunk decodes over up to `n` workers. Calls made in one tick go out as one batch per
 * worker.
 */
export function hunkPool(spawn: () => Worker, n: number): HunkPool {
  const slots: Slot[] = [];
  const waiting = new Map<number, Waiter>();
  let queue: {job: HunkJob; size: number}[] = [];
  let next = 0;
  const settle = (s: Slot, r: HunkReply) => {
    const p = waiting.get(r.id);
    waiting.delete(r.id);
    s.ids.delete(r.id);
    if (r.error || !r.data) p?.[1](new Error(r.error ?? "CHD worker sent nothing"));
    else p?.[0](r.data);
  };
  const make = (): Slot => {
    const s: Slot = {w: spawn(), ids: new Set()};
    s.w.onmessage = (e: MessageEvent<HunkReply[]>) => {
      for (const r of e.data) settle(s, r);
    };
    s.w.onerror = (e) => {
      for (const id of s.ids) settle(s, {id, error: "CHD worker failed: " + e.message});
      s.w.terminate();
      slots.splice(slots.indexOf(s), 1);
    };
    slots.push(s);
    return s;
  };
  const flush = () => {
    const q = queue;
    queue = [];
    while (slots.length < Math.min(n, q.length)) make();
    const per = Math.ceil(q.length / slots.length);
    const order = [...slots].sort((a, b) => a.ids.size - b.ids.size);
    for (let k = 0; k * per < q.length; k++) {
      const part = q.slice(k * per, (k + 1) * per);
      const s = order[k % order.length];
      for (const p of part) s.ids.add(p.job.id);
      const batch: HunkBatch = {size: part[0].size, jobs: part.map((p) => p.job)};
      s.w.postMessage(
        batch,
        part.map((p) => p.job.src.buffer as ArrayBuffer),
      );
    }
  };
  return {
    decode(codec, src, size) {
      if (queue.length === 0) queueMicrotask(flush);
      const job: HunkJob = {id: ++next, codec, src};
      queue.push({job, size});
      return new Promise((res, rej) => waiting.set(job.id, [res, rej]));
    },
  };
}
