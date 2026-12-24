import {decodeHunk} from "@psx/scan/chd-codecs";
import type {HunkBatch, HunkReply} from "@psx/scan/chd-pool";

const post = (m: HunkReply[], t: Transferable[] = []) =>
  (self as unknown as Worker).postMessage(m, t);

self.onmessage = async (e: MessageEvent<HunkBatch>) => {
  const {size, jobs} = e.data;
  const out: HunkReply[] = [];
  for (const j of jobs) {
    try {
      // optilint-disable-next-line await-in-loop -- one thread: decoding the batch concurrently gains nothing
      out.push({id: j.id, decoded: await decodeHunk(j.codec, j.src, size, j.crc)});
    } catch (err) {
      out.push({id: j.id, error: (err as Error).message ?? String(err)});
    }
  }
  post(
    out,
    out.flatMap((r) => (r.decoded ? [r.decoded.data.buffer] : [])),
  );
};
