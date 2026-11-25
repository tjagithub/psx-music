import { describe, expect, test } from 'bun:test';
import { scanFile } from '../src/scan/files';
import { encodeAdpcm, makeSeq, makeVab, sine } from './fixtures';

const vags = [encodeAdpcm(sine(28 * 90, 40)), encodeAdpcm(sine(28 * 60, 56), true), encodeAdpcm(sine(28 * 120, 30))];
const vab = makeVab({ 0: [{ vag: 1 }], 1: [{ vag: 2 }], 2: [{ vag: 3 }] }, vags);
const vhLen = 32 + 2048 + 3 * 512 + 512;
const seq = makeSeq([0x00, 0xc0, 1, 0x00, 0x90, 60, 100, 0x83, 0x60, 0x80, 60, 0, 0x00, 0xff, 0x2f]);

/** VH and a song, then filler, then the VB at `at` (archives align their entries). */
function archive(at: number): Uint8Array {
  const vb = vab.subarray(vhLen);
  const out = new Uint8Array(at + vb.length).fill(0xff);
  out.set(vab.subarray(0, vhLen), 0);
  out.set(seq, vhLen);
  out.set(vb, at);
  return out;
}

describe('VB search', () => {
  test('finds samples stored far from their header in the same file', async () => {
    const d = archive(0x31008);
    const f = new File([d as BlobPart], 'GAME.PKG');
    const r = await scanFile(f, [f], () => {});
    expect(r.banks).toHaveLength(1);
    const b = r.banks[0];
    expect(b.vbFrom).toBe('GAME.PKG@0x31008');
    expect(b.vb).toEqual(vab.subarray(vhLen));
  });

  test('leaves samples right after the header alone', async () => {
    const f = new File([vab as BlobPart], 'BGM.VAB');
    const r = await scanFile(f, [f], () => {});
    expect(r.banks[0].vbFrom).toBe('inline');
  });
});
