import type { Sequence } from '../formats/seq';
import type { Bank, Options } from '../player/types';
import { renderSong } from './render';
import { encodeRender, type ExportFormat, type WavInfo } from './wav';

export interface RenderJob {
  seq: Sequence;
  /** Banks are sent once per worker: bank is only set when bankKey differs from the worker's last one. */
  bankKey: number;
  bank?: Bank;
  opts: Options;
  maxSec: number;
  fmt: ExportFormat;
  mono?: boolean;
  info?: WavInfo;
}
export type RenderReply = { sec: number; data?: Uint8Array; error?: string };

let cached: { key: number; bank: Bank } | null = null;
const post = (m: RenderReply, t: Transferable[] = []) => (self as unknown as Worker).postMessage(m, t);

self.onmessage = async (e: MessageEvent<RenderJob>) => {
  const j = e.data;
  try {
    if (j.bank) cached = { key: j.bankKey, bank: j.bank };
    if (!cached || cached.key !== j.bankKey) throw new Error('no bank sent');
    const { L, R } = await renderSong(j.seq, cached.bank, j.opts, j.maxSec, (sec) => post({ sec }));
    const data = encodeRender(L, R, j.fmt, j.mono, j.info);
    post({ sec: L.length / 44100, data }, [data.buffer]);
  } catch (err) {
    post({ sec: 0, error: (err as Error).message ?? String(err) });
  }
};
