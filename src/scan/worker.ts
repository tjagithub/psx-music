import { useHunkPool } from './chd';
import { hunkPool } from './chd-pool';
import ChdWorker from './chd-worker.ts?worker';
import { scanFile } from './files';
import type { FoundBank, FoundSeq, FoundVag } from './scanner';

export interface ScanRequest {
  files: File[];
}
export type ScanReply =
  | { t: 'progress'; file: string; index: number; count: number; frac: number }
  | {
      t: 'file';
      file: string;
      kind: string;
      banks: FoundBank[];
      seqs: FoundSeq[];
      vags: FoundVag[];
      tags?: Record<string, string>;
      error?: string;
    }
  | { t: 'done' };

if (typeof Worker !== 'undefined') useHunkPool(hunkPool(() => new ChdWorker(), Math.min(8, navigator.hardwareConcurrency || 4)));

const post = (m: ScanReply, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);

self.onmessage = async (e: MessageEvent<ScanRequest>) => {
  const { files } = e.data;
  const skip = /\.(cue|txt|nfo|sbi|ccd|sub|m3u|jpg|png)$/i;
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    if (skip.test(f.name) || /\.vb$/i.test(f.name)) continue;
    try {
      // optilint-disable-next-line await-in-loop -- one file at a time keeps memory bounded
      const r = await scanFile(f, files, (frac) => post({ t: 'progress', file: f.name, index: i, count: files.length, frac }));
      const transfer = [...r.banks.map((b) => b.vb.buffer), ...r.vags.map((v) => v.data.buffer)] as ArrayBuffer[];
      post({ t: 'file', file: f.name, kind: r.kind, banks: r.banks, seqs: r.seqs, vags: r.vags, tags: r.tags }, transfer);
    } catch (err) {
      post({ t: 'file', file: f.name, kind: 'error', banks: [], seqs: [], vags: [], error: String(err) });
    }
  }
  post({ t: 'done' });
};
