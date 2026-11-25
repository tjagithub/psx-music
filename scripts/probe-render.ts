import type { Sequence } from '../src/formats/seq';
import { Engine } from '../src/player/engine';
import type { Bank } from '../src/player/types';
import { RATE } from '../src/spu/spu';

/** Plays a song headless and reports how each voice ended. */
export function renderStats(seq: Sequence, bank: Bank, sec = 60): void {
  const e = new Engine();
  e.handle({ t: 'load', seq, bank });
  e.handle({ t: 'play' });
  const block = 64;
  const l = new Float32Array(block);
  const r = new Float32Array(block);
  const voices = (e as unknown as { spu: { voices: { on: boolean; keyed: boolean; env: { phase: number; level: number } }[] } }).spu.voices;
  const prev = voices.map((v) => ({ on: v.on, keyed: v.keyed }));
  const ends = { keyOffRelease: 0, endFlag: 0, stolen: 0 };
  let heldMax = 0;
  let peak = 0;
  let clipped = 0;
  let total = 0;
  for (let t = 0; t < sec * RATE && e.playing; t += block) {
    e.render(l, r, 0, block);
    for (const x of l) {
      peak = Math.max(peak, Math.abs(x));
      if (Math.abs(x) >= 0.999) clipped++;
    }
    total += block;
    let held = 0;
    voices.forEach((v, i) => {
      const p = prev[i];
      if (p.keyed && !v.keyed) {
        if (v.env.phase === 4 && v.env.level === 0) ends.endFlag++;
        else ends.keyOffRelease++;
      }
      if (v.on && v.keyed) held++;
      p.on = v.on;
      p.keyed = v.keyed;
    });
    heldMax = Math.max(heldMax, held);
  }
  console.log({ ends, heldMax, peak, clippedPct: +((100 * clipped) / total).toFixed(3) });
}
