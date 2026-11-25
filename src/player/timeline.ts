import { END, NOTE_OFF, NOTE_ON, PROGRAM, type Sequence, TEMPO } from '../formats/seq';
import { SeqCursor } from './cursor';

export interface TNote {
  ch: number;
  note: number;
  vel: number;
  prog: number;
  t0: number;
  t1: number;
}

export interface Timeline {
  notes: TNote[];
  duration: number;
  fadeAt: number;
  minNote: number;
  maxNote: number;
  channels: number;
}

const MAX_SEC = 3600;

/** Precomputes note spans and duration, playing infinite loops "loops" times then fading. */
export function buildTimeline(seq: Sequence, loops: number, fadeSec: number): Timeline {
  const cur = new SeqCursor(seq);
  const open = new Map<number, TNote>();
  const progs = new Array(64).fill(0);
  const notes: TNote[] = [];
  let t = 0;
  let tempo = seq.tempo;
  let fadeAt = -1;
  let guard = 0;
  let chans = 0;
  const close = (key: number) => {
    const n = open.get(key);
    if (n) {
      n.t1 = t;
      open.delete(key);
    }
  };
  for (let e = cur.event; e && guard++ < 4_000_000; e = cur.event) {
    t += (e.delta * tempo) / 1e6 / seq.resolution;
    if (fadeAt >= 0 && t >= fadeAt + fadeSec) {
      t = fadeAt + fadeSec;
      break;
    }
    if (t > MAX_SEC || e.kind === END) break;
    const key = e.ch * 128 + e.a;
    if (e.kind === NOTE_ON) {
      close(key);
      const n = { ch: e.ch, note: e.a, vel: e.b, prog: progs[e.ch], t0: t, t1: t };
      open.set(key, n);
      notes.push(n);
      chans |= 1 << e.ch;
    } else if (e.kind === NOTE_OFF) close(key);
    else if (e.kind === PROGRAM) progs[e.ch] = e.a;
    else if (e.kind === TEMPO) tempo = e.a;
    const before = cur.passes;
    cur.next();
    if (cur.infinite && cur.passes > before && cur.passes >= loops && fadeAt < 0) fadeAt = t;
  }
  for (const k of [...open.keys()]) close(k);
  let minNote = 127;
  let maxNote = 0;
  for (const n of notes) {
    if (n.note < minNote) minNote = n.note;
    if (n.note > maxNote) maxNote = n.note;
  }
  if (minNote > maxNote) [minNote, maxNote] = [48, 72];
  return { notes, duration: t, fadeAt, minNote, maxNote, channels: chans };
}
