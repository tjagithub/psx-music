import { describe, expect, test } from 'bun:test';
import { parseAkaoSeq } from '../src/formats/akao';
import { parseVh } from '../src/formats/vab';
import { END, NOTE_OFF, NOTE_ON, type SeqEvent, type Sequence, SLUR } from '../src/formats/seq';
import { Engine } from '../src/player/engine';
import type { Bank } from '../src/player/types';
import { encodeAdpcm, makeVab, sine } from './fixtures';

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

const C = 0x03;
const D = 2 * 11 + 3;
const E = 4 * 11 + 3;
const REST = 0x8f + 3;

describe('AKAO events', () => {
  test('legato: CC slurs the notes after the next one; CD ends it at the note before', () => {
    const seq = song([0xa5, 4, 0xcc, C, D, E, 0xcd, C, REST, 0xa0]);
    expect(ticks(seq, [NOTE_ON, NOTE_OFF, SLUR]).map(([t, k, a]) => [t, k, a])).toEqual([
      [0, NOTE_ON, 48],
      [24, SLUR, 0], [24, NOTE_OFF, 48], [24, NOTE_ON, 50],
      [48, SLUR, 0], [48, NOTE_OFF, 50], [48, NOTE_ON, 52],
      [70, NOTE_OFF, 52], [72, NOTE_ON, 48],
      [94, NOTE_OFF, 48],
    ]);
  });

  test('0x83 (the last B) is a note, not a tie', () => {
    const seq = song([0xa5, 4, 0x83, 0xa0]);
    expect(ticks(seq, [NOTE_ON]).map(([, , a]) => a)).toEqual([59]);
  });
});

const vab = makeVab({ 0: [{ vag: 1 }] }, [encodeAdpcm(sine(28 * 64, 56), true)]);
const h = parseVh(vab)!;
const bank: Bank = { name: 't', mvol: h.mvol, programs: h.programs, vagOffsets: h.vagOffsets, vagSizes: h.vagSizes, vb: vab.subarray(h.headerSize) };
const ev = (delta: number, kind: number, a = 0, b = 0): SeqEvent => ({ delta, kind, ch: 0, a, b });

/** Plays events at 120 bpm, 48 ticks a quarter (one tick = 1/96 s); returns the engine after each 64 samples. */
function play(events: SeqEvent[], samples: number, look: (e: Engine, at: number) => void): void {
  const seq: Sequence = { resolution: 48, tempo: 500000, beats: 0, events, byteLength: 0, linear: true };
  const e = new Engine();
  e.handle({ t: 'load', seq, bank });
  e.handle({ t: 'play' });
  const L = new Float32Array(64);
  const R = new Float32Array(64);
  for (let at = 0; at < samples; at += 64) {
    e.render(L, R, 0, 64);
    look(e, at + 64);
  }
}

describe('AKAO effects in the sequencer', () => {
  test('a slur moves the sounding voice to the new note without a key on', () => {
    const events = [ev(0, NOTE_ON, 60, 127), ev(24, SLUR), ev(0, NOTE_OFF, 60), ev(0, NOTE_ON, 62, 127), ev(24, NOTE_OFF, 62), ev(0, END)];
    let first: unknown = null;
    let after = null as { voice: unknown; on: number; note: number } | null;
    play(events, 44100 * 0.4, (e, at) => {
      const on = e.spu.voices.filter((v) => v.on);
      if (at <= 4096 && !first) first = on[0];
      if (at > 12000 && at < 14000) after = { voice: on[0], on: on.length, note: on[0].note };
    });
    expect(after).toEqual({ voice: first, on: 1, note: 62 });
  });
});
