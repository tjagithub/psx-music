import type { Sequence } from '../formats/seq';
import { Engine } from '../player/engine';
import type { Bank, Options } from '../player/types';
import { RATE } from '../spu/spu';

/** Renders a song offline with the same engine the live player uses. */
export async function renderSong(
  seq: Sequence,
  bank: Bank,
  opts: Options,
  maxSec: number,
  onProgress?: (sec: number) => void,
): Promise<{ L: Float32Array; R: Float32Array }> {
  const e = new Engine();
  e.handle({ t: 'opts', ...opts, mute: opts.mute ?? 0 });
  e.handle({ t: 'load', seq, bank });
  e.handle({ t: 'play' });
  const block = 4096;
  const max = Math.ceil(maxSec * RATE);
  const L: Float32Array[] = [];
  const R: Float32Array[] = [];
  let total = 0;
  while ((e.playing || total === 0) && total < max) {
    const l = new Float32Array(block);
    const r = new Float32Array(block);
    e.render(l, r, 0, block);
    L.push(l);
    R.push(r);
    total += block;
    if (L.length % 64 === 0) {
      onProgress?.(total / RATE);
      await new Promise((res) => setTimeout(res, 0));
    }
  }
  const join = (parts: Float32Array[]) => {
    const out = new Float32Array(total);
    parts.forEach((p, i) => out.set(p, i * block));
    return out;
  };
  return { L: join(L), R: join(R) };
}
