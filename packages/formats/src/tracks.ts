import {END, LOOP_END, LOOP_START, NOTE_OFF, type SeqEvent, type Sequence} from "./seq";

// Driver formats (FFT, AKAO, Konami…) store one byte stream per track, each with its own
// loops. They are run separately and merged into the single event list the engine plays.

export interface TrackOut {
  /** Dt schedules the event that many ticks after the track's current tick. */
  emit(kind: number, a: number, b?: number, dt?: number): void;
  /** Notes an event the player leaves out, by opcode or name. */
  skip(label: string): void;
}

export interface Track {
  tick: number;
  /** Tick of the infinite-loop point, once the track has passed it. */
  loopTick: number;
  /** Set when the track jumped back to its loop point. */
  jumped: boolean;
  done: boolean;
  /** Channel the track plays on now; defaults to its index. */
  ch?: number;
  step(out: TrackOut): void;
  /** Ends notes still sounding where the unrolled song stops. */
  release?(out: TrackOut): void;
}

interface Timed extends SeqEvent {
  tick: number;
}

const MAX_STEPS = 200000;

type Tally = Record<string, number>;

function run(t: Track, ch: number, until: number, sink: Timed[] | null, skipped: Tally): void {
  const out: TrackOut = {
    emit(kind, a, b = 0, dt = 0) {
      // A note that ends right on the loop point still needs its note-off before the jump back.
      const at = t.tick + dt;
      if (sink && (at < until || (at === until && kind === NOTE_OFF)))
        sink.push({tick: at, delta: 0, kind, ch: t.ch ?? ch, a, b});
    },
    skip(label) {
      if (sink && t.tick < until) skipped[label] = (skipped[label] ?? 0) + 1;
    },
  };
  for (let n = 0; !t.done && t.tick < until && n < MAX_STEPS; n++) {
    t.step(out);
    if (!sink && t.jumped) return;
  }
  if (sink && !t.done) t.release?.(out);
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/**
 * Merges tracks (track i → channel i); looping tracks are unrolled to the LCM of their loop
 * lengths.
 */
export function flatten(
  make: () => Track[],
  resolution: number,
  tempo: number,
  byteLength: number,
): Sequence {
  const probe = make();
  let start = 0;
  let period = 0;
  let maxLen = 0;
  const lens = new Map<number, number>();
  for (const t of probe) {
    run(t, 0, Infinity, null, {});
    if (t.jumped && t.tick > t.loopTick) {
      const len = t.tick - t.loopTick;
      start = Math.max(start, t.loopTick);
      maxLen = Math.max(maxLen, len);
      lens.set(len, (lens.get(len) ?? 0) + 1);
      period = period ? (period / gcd(period, len)) * len : len;
    } else start = Math.max(start, t.tick);
  }
  // Tracks whose loops drift apart (no small common period): follow the majority length.
  if (period > maxLen * 8) period = [...lens].sort((x, y) => y[1] - x[1] || y[0] - x[0])[0][0];
  const looping = period > 0;
  const until = looping ? start + period : Infinity;
  const all: Timed[] = [];
  const skipped: Tally = {};
  make().forEach((t, ch) => run(t, ch, until, all, skipped));
  all.sort((x, y) => x.tick - y.tick);
  const endTick = looping ? until : all.reduce((m, e) => Math.max(m, e.tick), 0);
  if (looping) {
    const at = all.findIndex((e) => e.tick >= start);
    all.splice(at < 0 ? all.length : at, 0, {
      tick: start,
      delta: 0,
      kind: LOOP_START,
      ch: 0,
      a: 0,
      b: 20,
    });
    all.push({tick: until, delta: 0, kind: LOOP_END, ch: 0, a: 0, b: 30});
  }
  all.push({tick: endTick, delta: 0, kind: END, ch: 0, a: 0, b: 0});
  let last = 0;
  const events: SeqEvent[] = all.map((e) => {
    const ev = {delta: e.tick - last, kind: e.kind, ch: e.ch, a: e.a, b: e.b};
    last = e.tick;
    return ev;
  });
  return {resolution, tempo, beats: 0, events, byteLength, linear: true, skipped};
}
