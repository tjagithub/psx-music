// Finds where a song repeats, from the notes it plays. The driver's own state is no help: muted tracks
// and settings from before the first note keep it from repeating when the music does.
import {BEND, CC, NOTE_OFF, NOTE_ON, PROGRAM, REFRESH} from "./seq";

export interface Timed {
  us: number;
  tick: number;
  kind: number;
  ch: number;
  a: number;
  b: number;
}

/** What a player channel holds: program, volume, pan, slot volume, bend. */
export type Sent = [prog: number, vol: number, pan: number, slotVol: number, bend: number];

export interface ChannelState {
  sent: Sent;
  held: Set<number>;
}

export const freshState = (): ChannelState => ({sent: [0, 127, 64, 127, 0], held: new Set()});

/** Follows one event in its channel's state. */
export function follow(s: ChannelState, e: Timed): void {
  if (e.kind === NOTE_ON) s.held.add(e.a);
  else if (e.kind === NOTE_OFF) s.held.delete(e.a);
  else if (e.kind === PROGRAM) s.sent[0] = e.a;
  else if (e.kind === BEND) s.sent[4] = e.a;
  else if (e.kind === CC && e.a === 123) s.held.clear();
  else if (e.kind === CC) s.sent[[7, 10, 11].indexOf(e.a) + 1] = e.b;
}

/** The last item that passes a test. */
export function lastOf<T>(list: T[], test: (x: T) => boolean): T | undefined {
  for (let i = list.length - 1; i >= 0; i--) if (test(list[i])) return list[i];
  return undefined;
}

const SLACK = 4000; // microseconds that count as the same moment
const SPAN = 2 ** 20; // more than the moments in a song

/** One sound of a channel: when, and a number for what it is. */
interface Sound {
  us: number;
  id: number;
}

/** A channel's period (0 fits any) and the time from which it repeats. */
interface Period {
  len: number;
  from: number;
}

/** What can be heard of each channel: notes with their settings, ends of notes, live changes. */
function sounds(events: Timed[]): Sound[][] {
  const ids = new Map<string, number>();
  const states: ChannelState[] = [];
  const out: Sound[][] = [];
  for (const e of events) {
    const s = (states[e.ch] ??= freshState());
    follow(s, e);
    const ends = e.kind === NOTE_OFF || (e.kind === CC && e.a === 123);
    const live = e.kind === REFRESH || (e.kind === BEND && s.held.size > 0);
    if (e.kind !== NOTE_ON && !ends && !live) continue;
    const [prog, vol, pan, ...rest] = s.sent;
    // The driver takes both 63 and 64 as the centre.
    const what = ends
      ? [e.kind, e.a]
      : [e.kind, e.a, e.b, prog, vol, pan === 63 ? 64 : pan, ...rest];
    const name = what.join();
    const id = ids.get(name) ?? ids.size;
    ids.set(name, id);
    (out[e.ch] ??= []).push({us: e.us, id});
  }
  return out.filter(Boolean);
}

/** The last time at which the channel does not repeat after `len`. */
function lastMiss(list: Sound[], at: Set<number>, len: number, end: number): number {
  const has = (id: number, us: number): boolean => {
    const k = id * SPAN + Math.round(us / SLACK);
    return at.has(k) || at.has(k - 1) || at.has(k + 1);
  };
  const ahead = lastOf(list, (s) => s.us + len < end - SLACK && !has(s.id, s.us + len));
  const back = lastOf(list, (s) => s.us >= len && !has(s.id, s.us - len));
  return Math.max(0, ahead?.us ?? 0, back ? back.us - len : 0);
}

/** The shortest period that holds for the whole second half of the run. */
function period(list: Sound[], end: number): Period | null {
  const half = end / 2;
  const ref = list.findIndex((s) => s.us >= half);
  if (ref < 0) return {len: 0, from: list.at(-1)?.us ?? 0};
  const at = new Set(list.map((s) => s.id * SPAN + Math.round(s.us / SLACK)));
  for (const s of list.slice(ref + 1)) {
    const len = s.us - list[ref].us;
    if (len > half) break;
    if (s.id !== list[ref].id || len <= SLACK) continue;
    const from = lastMiss(list, at, len, end);
    if (from <= half) return {len, from};
  }
  return null;
}

const fits = (p: Period, len: number): boolean =>
  !p.len || Math.abs(len - Math.round(len / p.len) * p.len) < SLACK;

export interface Loop {
  from: number;
  to: number;
  /** Channels that do not repeat with the loop: their length differs from the others'. */
  loose: number;
}

/** The shortest loop that the most channels of a run of `end` microseconds repeat with. */
export function findLoop(events: Timed[], end: number): Loop | null {
  const heard = sounds(events);
  const periods = heard.map((l) => period(l, end)).filter((p) => p !== null);
  let best: Period[] = [];
  let len = 0;
  for (const p of periods) {
    for (let l = p.len; l > 0 && l <= end / 2; l += p.len) {
      const ok = periods.filter((q) => fits(q, l));
      if (ok.length > best.length || (ok.length === best.length && l < len - SLACK)) {
        best = ok;
        len = l;
      }
    }
  }
  if (!len) return null;
  const from = Math.max(...best.map((p) => p.from));
  return {from, to: from + len, loose: heard.length - best.length};
}
