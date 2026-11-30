import {decodeHunk} from "./chd";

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

const post = (m: HunkReply[], t: Transferable[] = []) =>
  (self as unknown as Worker).postMessage(m, t);

self.onmessage = async (e: MessageEvent<HunkBatch>) => {
  const {size, jobs} = e.data;
  const out: HunkReply[] = [];
  for (const j of jobs) {
    try {
      // optilint-disable-next-line await-in-loop -- one thread: decoding the batch concurrently gains nothing
      out.push({id: j.id, data: await decodeHunk(j.codec, j.src, size)});
    } catch (err) {
      out.push({id: j.id, error: (err as Error).message ?? String(err)});
    }
  }
  post(
    out,
    out.flatMap((r) => (r.data ? [r.data.buffer] : [])),
  );
};
