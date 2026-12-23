import {BarMap} from "./bars";
import {
  BAR,
  END,
  LOOP_START,
  NOTE_OFF,
  NOTE_ON,
  PROGRAM,
  type SeqEvent,
  type Sequence,
  TEMPO,
} from "./seq";
import {SeqCursor} from "./cursor";
import {barLead, type Meter, meterOf} from "./meter";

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
  /** Where each tempo starts: tick (counting on through loops), time, and seconds per tick. */
  tempoMap: {tick: number; t: number; spt: number}[];
  ticks: number;
  meter: Meter;
}

const MAX_SEC = 3600;

/** The notes so far: those still sounding by channel and key, and each channel's program. */
interface Voicing {
  open: Map<number, TNote>;
  progs: number[];
  notes: TNote[];
  channels: number;
}

function closeNote(open: Map<number, TNote>, key: number, t: number): void {
  const n = open.get(key);
  if (n) {
    n.t1 = t;
    open.delete(key);
  }
}

function closeAll(open: Map<number, TNote>, t: number): void {
  for (const k of open.keys()) closeNote(open, k, t);
}

function playEvent(v: Voicing, e: SeqEvent, t: number): void {
  const key = e.ch * 128 + e.a;
  if (e.kind === NOTE_ON) {
    closeNote(v.open, key, t);
    const n = {ch: e.ch, note: e.a, vel: e.b, prog: v.progs[e.ch], t0: t, t1: t};
    v.open.set(key, n);
    v.notes.push(n);
    v.channels |= 1 << e.ch;
  } else if (e.kind === NOTE_OFF) closeNote(v.open, key, t);
  else if (e.kind === PROGRAM) v.progs[e.ch] = e.a;
}

/** Keeps the tempo map short enough for songs that change tempo all the time. */
function markTempo(map: Timeline["tempoMap"], tick: number, t: number, spt: number): void {
  if (map.length < 20_000 && map.at(-1)?.spt !== spt) map.push({tick, t, spt});
}

/** The lowest and highest note played; a middle range when there are none. */
function noteRange(notes: TNote[]): [number, number] {
  let minNote = 127;
  let maxNote = 0;
  for (const n of notes) {
    if (n.note < minNote) minNote = n.note;
    if (n.note > maxNote) maxNote = n.note;
  }
  return minNote > maxNote ? [48, 72] : [minNote, maxNote];
}

/** Moves on; true when an endless loop has now played often enough. */
function step(cur: SeqCursor, bars: BarMap, tick: number, loops: number): boolean {
  const before = cur.passes;
  if (cur.next()) bars.jump(tick);
  return cur.infinite && cur.passes > before && cur.passes >= loops;
}

function barEvent(bars: BarMap, e: SeqEvent, tick: number): void {
  if (e.kind === BAR) bars.set(tick, e.a);
  else if (e.kind === LOOP_START) bars.loopStart(tick);
}

/** Precomputes note spans and duration, playing infinite loops "loops" times then fading. */
export function buildTimeline(seq: Sequence, loops: number, fadeSec: number): Timeline {
  const cur = new SeqCursor(seq);
  const v: Voicing = {
    open: new Map(),
    progs: Array.from({length: 64}, () => 0),
    notes: [],
    channels: 0,
  };
  let t = 0;
  let tempo = seq.tempo;
  let fadeAt = -1;
  let guard = 0;
  const tempoMap: Timeline["tempoMap"] = [{tick: 0, t: 0, spt: seq.tempo / 1e6 / seq.resolution}];
  let tick = 0;
  const meter = meterOf(seq);
  const bars = new BarMap(seq.resolution, barLead(seq));
  for (let e = cur.event; e && guard++ < 4_000_000; e = cur.event) {
    tick += e.delta;
    t += (e.delta * tempo) / 1e6 / seq.resolution;
    if (fadeAt >= 0 && t >= fadeAt + fadeSec) {
      t = fadeAt + fadeSec;
      break;
    }
    if (t > MAX_SEC || e.kind === END) break;
    if (e.kind === TEMPO) {
      markTempo(tempoMap, tick, t, e.a / 1e6 / seq.resolution);
      tempo = e.a;
    } else playEvent(v, e, t);
    barEvent(bars, e, tick);
    if (step(cur, bars, tick, loops) && fadeAt < 0) fadeAt = t;
  }
  const {notes} = v;
  closeAll(v.open, t);
  const [minNote, maxNote] = noteRange(notes);
  return {
    notes,
    duration: t,
    fadeAt,
    minNote,
    maxNote,
    channels: v.channels,
    tempoMap,
    ticks: tick,
    meter: meter.sections ? {...meter, sections: bars.sections()} : meter,
  };
}
