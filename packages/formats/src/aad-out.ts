// Turns what the AAD sequencer does in its slots into one event list for the player.
import {
  type ChannelState,
  follow,
  freshState,
  lastOf,
  type Loop,
  type Sent,
  type Timed,
} from "./aad-loop";
import type {AadSlot} from "./aad-slot";
import {
  BEND,
  CC,
  END,
  LOOP_END,
  LOOP_START,
  NOTE_OFF,
  NOTE_ON,
  PROGRAM,
  REFRESH,
  type SeqEvent,
  TEMPO,
} from "./seq";

export const AAD_PPQN = 480;
const MAX_CHANNELS = 32;

interface OutChannel {
  sent: Sent;
  /** Keys that sound, by the note the sequence gave (transpose can change in between). */
  held: Map<number, number[]>;
}

/** The events that take a channel from one state to another. */
function changes(from: Sent, to: Sent): [kind: number, a: number, b: number][] {
  const out: [number, number, number][] = [];
  if (to[0] !== from[0]) out.push([PROGRAM, to[0], 0]);
  [7, 10, 11].forEach((cc, i) => {
    if (to[i + 1] !== from[i + 1]) out.push([CC, cc, to[i + 1]]);
  });
  if (to[4] !== from[4]) out.push([BEND, to[4], 0]);
  return out;
}

export class AadOut {
  /** Notes that had no free player channel. */
  dropped = 0;
  readonly events: Timed[] = [];
  private readonly map = new Map<number, number>();
  private readonly chans: OutChannel[] = [];
  /** The tempo changes: from which time and song position, and how long a tick takes. */
  private readonly tempos: {us: number; tick: number; len: number}[] = [];

  /** Song position of a time in microseconds. */
  private when(us: number): number {
    const t = lastOf(this.tempos, (x) => x.us <= us);
    return t ? t.tick + (us - t.us) / t.len : 0;
  }

  private emit(us: number, kind: number, ch = 0, a = 0, b = 0): void {
    this.events.push({us, tick: Math.round(this.when(us)), kind, ch, a, b});
  }

  tempo(us: number, quarter: number): void {
    const len = quarter / AAD_PPQN;
    if (len === this.tempos.at(-1)?.len) return;
    this.tempos.push({us, tick: this.when(us), len});
    this.emit(us, TEMPO, 0, quarter);
  }

  private channel(s: AadSlot, c: number, make: boolean): number {
    const id = s.index * 16 + c;
    const known = this.map.get(id);
    if (known !== undefined) return known;
    if (!make || this.chans.length === MAX_CHANNELS) return -1;
    const n = this.chans.push({sent: [0, 127, 64, 127, 0], held: new Map()}) - 1;
    this.map.set(id, n);
    return n;
  }

  /** Sends the settings that differ from what the player's channel has. */
  private send(us: number, n: number, want: Sent): void {
    for (const [kind, a, b] of changes(this.chans[n].sent, want)) this.emit(us, kind, n, a, b);
    this.chans[n].sent = want;
  }

  private sync(us: number, n: number, s: AadSlot, c: number): void {
    const prog = s.prog[c] === 255 ? this.chans[n].sent[0] : s.prog[c];
    this.send(us, n, [prog, s.vol[c], s.pan[c], s.volume, s.wheel[c] - 8192]);
  }

  noteOn(us: number, s: AadSlot, c: number, note: number, key: number, vel: number): void {
    const n = this.channel(s, c, true);
    if (n < 0) {
      this.dropped++;
      return;
    }
    this.sync(us, n, s, c);
    const {held} = this.chans[n];
    held.set(note, [...(held.get(note) ?? []).filter((k) => k !== key), key]);
    this.emit(us, NOTE_ON, n, key, vel);
  }

  noteOff(us: number, s: AadSlot, c: number, note: number): void {
    const n = this.channel(s, c, false);
    if (n < 0) return;
    for (const key of this.chans[n].held.get(note) ?? []) this.emit(us, NOTE_OFF, n, key);
    this.chans[n].held.delete(note);
  }

  /** The channel's settings reach the notes that sound already. */
  refresh(us: number, s: AadSlot, c: number): void {
    const n = this.channel(s, c, false);
    if (n < 0 || this.chans[n].held.size === 0) return;
    this.sync(us, n, s, c);
    this.emit(us, REFRESH, n);
  }

  /** The pitch wheel always reaches the notes that sound. */
  bend(us: number, s: AadSlot, c: number): void {
    const n = this.channel(s, c, false);
    if (n < 0 || this.chans[n].held.size === 0) return;
    const {sent} = this.chans[n];
    this.send(us, n, [sent[0], sent[1], sent[2], sent[3], s.wheel[c] - 8192]);
  }

  release(us: number, s: AadSlot, mask: number): void {
    for (let c = 0; c < 16; c++) {
      const n = (mask >> c) & 1 ? this.channel(s, c, false) : -1;
      if (n < 0 || this.chans[n].held.size === 0) continue;
      this.emit(us, CC, n, 123);
      this.chans[n].held.clear();
    }
  }

  /** The number of events up to a time, and what the channels hold then. */
  private stateAt(us: number): {index: number; states: ChannelState[]} {
    const states = this.chans.map(freshState);
    const next = this.events.findIndex((e) => e.us > us + 1);
    const index = next < 0 ? this.events.length : next;
    for (const e of this.events.slice(0, index)) if (e.kind !== TEMPO) follow(states[e.ch], e);
    return {index, states};
  }

  /** The song up to `endUs`, or with an endless loop. */
  finish(endUs: number, loop: Loop | null): SeqEvent[] {
    const us = loop?.to ?? endUs;
    const end = this.stateAt(us);
    const events = this.events.slice(0, end.index);
    const tick = Math.round(this.when(us));
    const add = (kind: number, ch = 0, a = 0, b = 0): void => {
      events.push({us, tick, kind, ch, a, b});
    };
    if (loop) {
      // A pass starts with the settings and the held notes it had the first time.
      const start = this.stateAt(loop.from);
      end.states.forEach(({sent, held}, n) => {
        const want = start.states[n];
        for (const k of held) if (!want.held.has(k)) add(NOTE_OFF, n, k);
        for (const [kind, a, b] of changes(sent, want.sent)) add(kind, n, a, b);
      });
      const tempoAt = (t: number) => lastOf(this.tempos, (x) => x.us <= t)?.len ?? 0;
      const tempo = tempoAt(loop.from);
      if (tempo && tempo !== tempoAt(us)) add(TEMPO, 0, Math.round(tempo * AAD_PPQN));
      add(LOOP_END, 0, 0, 30);
      const at = {us: loop.from, tick: Math.round(this.when(loop.from))};
      events.splice(start.index, 0, {...at, kind: LOOP_START, ch: 0, a: 0, b: 20});
    }
    add(END);
    let last = 0;
    return events.map(({kind, ch, a, b, tick: t}) => {
      const delta = Math.max(0, t - last);
      last += delta;
      return {delta, kind, ch, a, b};
    });
  }
}
