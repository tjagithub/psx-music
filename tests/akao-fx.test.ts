import { describe, expect, test } from 'bun:test';
import { parseAkaoSeq } from '../src/formats/akao';
import { NOTE_ON, type Sequence } from '../src/formats/seq';

/** One-track AKAO v2 sequence. */
function song(track: number[]): Sequence {
  const d = [0x41, 0x4b, 0x41, 0x4f, 7, 0, (0x12 + track.length) & 0xff, (0x12 + track.length) >> 8, 0, 0, 0x98, 0x02, 0x24, 0x15, 0x43, 0x47, 1, 0, 0, 0];
  while (d.length < 0x22) d.push(0);
  const s = parseAkaoSeq(Uint8Array.from([...d, ...track]), 0);
  if (!s) throw new Error('not parsed');
  expect(s.unknown).toEqual([]);
  return s.seq;
}

/** Events with absolute ticks. */
function ticks(seq: Sequence, kinds: number[]): [number, number, number, number][] {
  let t = 0;
  return seq.events.flatMap((e) => ((t += e.delta), kinds.includes(e.kind) ? [[t, e.kind, e.a, e.b] as [number, number, number, number]] : []));
}

describe('AKAO events', () => {
  test('0x83 (the last B) is a note, not a tie', () => {
    const seq = song([0xa5, 4, 0x83, 0xa0]);
    expect(ticks(seq, [NOTE_ON]).map(([, , a]) => a)).toEqual([59]);
  });
});
