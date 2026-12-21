import {NOTE_ON, type Sequence, TEMPO} from "./seq";

/** Bars for the ruler, in ticks: beat length, beats per bar, and the tick of a downbeat. */
export interface Meter {
  beat: number;
  perBar: number;
  offset: number;
  /** The time signature's lower number, for its name. */
  note: number;
  /** True when guessed from the notes; false when the file gives a time signature. */
  guessed: boolean;
}

/** The beat length the guess aims for: 60-200 BPM. */
const MIN_BEAT_SEC = 0.3;
const MAX_BEAT_SEC = 0.8;

/** The header's time signature, when it gives a usable one. */
function headerMeter(seq: Sequence): Meter | null {
  // a header of 1 beat per bar is a placeholder (Vandal Hearts writes 1/16), so it is guessed
  if (!(seq.beats >= 2 && seq.beats <= 16)) return null;
  const note = seq.beatNote ?? 4;
  return {
    beat: Math.round((seq.resolution * 4) / note),
    perBar: seq.beats,
    offset: 0,
    note,
    guessed: false,
  };
}

interface Onset {
  t: number;
  w: number;
  low: boolean;
}

/** Note onsets, the bass onsets of each channel, and the tempo set within the first beat. */
function onsets(seq: Sequence) {
  let tick = 0;
  let tempo = seq.tempo;
  const on: Onset[] = [];
  const low = new Map<number, number[]>();
  for (const e of seq.events) {
    tick += e.delta;
    if (e.kind === TEMPO && tick < seq.resolution) tempo = e.a;
    if (e.kind !== NOTE_ON || !e.b) continue;
    on.push({t: tick, w: (e.b / 127) * (e.a < 50 ? 4 : 1), low: e.a < 50});
    if (e.a < 50) low.set(e.ch, [...(low.get(e.ch) ?? []), tick]);
  }
  return {on, low, tempo};
}

/** Songs often start a few ticks late: the commonest onset position within a beat. */
function leadIn(on: Onset[], beat: number): number {
  const lead = new Map<number, number>();
  for (const n of on) lead.set(n.t % beat, (lead.get(n.t % beat) ?? 0) + n.w);
  return [...lead].sort((a, b) => b[1] - a[1])[0][0];
}

/** The phase of an m-unit bar holding the most weight, and how far above average it is. */
function bestPhase(bins: Map<number, number>, total: number, m: number) {
  let best = {r: 0, ph: 0};
  for (let ph = 0; ph < m; ph++) {
    let sum = 0;
    for (const [b, w] of bins) if ((((b - ph) % m) + m) % m === 0) sum += w;
    const r = total ? sum / (total / m) : 0;
    if (r > best.r) best = {r, ph};
  }
  return best;
}

/** Scores bars of m units of u ticks by the weight of the notes near their downbeats. */
function accents(notes: Onset[], shift: number, u: number, m: number) {
  const bins = new Map<number, number>();
  let total = 0;
  for (const n of notes) {
    const r = (((n.t - shift) % u) + u) % u;
    if (r > u / 8 && u - r > u / 8) continue;
    const b = Math.round((n.t - shift) / u);
    bins.set(b, (bins.get(b) ?? 0) + n.w);
    total += n.w;
  }
  return bestPhase(bins, total, m);
}

/** Beats per bar the bass cycle may give that are neither 3 nor 4 based. */
const UNEVEN = [5, 7, 11, 13];

/** Beats per bar that a bass cycle of n beats settles, or null when it doesn't. */
function cycleBar(n: number): number | null {
  if (n && n % 12 && n % 4 === 0) return 4;
  if (n && n % 12 && n % 3 === 0) return 3;
  if (UNEVEN.includes(n)) return n;
  return n === 10 || n === 14 ? n / 2 : null;
}

// Sony SEQ headers give the signature; driver formats don't, so it guesses 3 or 4 beats from which
// downbeats carry the most note weight (bass notes count most).
export function meterOf(seq: Sequence): Meter {
  const header = headerMeter(seq);
  if (header) return header;
  const res = seq.resolution;
  const {on, low, tempo} = onsets(seq);
  const secPerRes = tempo / 1e6;
  const beat = secPerRes > MAX_BEAT_SEC ? res / 2 : secPerRes < MIN_BEAT_SEC ? res * 2 : res;
  if (on.length < 8) return {beat, perBar: 4, offset: 0, note: 4, guessed: true};
  const shift = leadIn(on, beat);
  // the low notes alone mark bars better than the melody; all notes when there are few
  const lows = on.filter((n) => n.low);
  const notes = lows.length >= 16 ? lows : on;
  const score = (m: number) =>
    Math.max(accents(notes, shift, res / 2, m * 2).r, accents(notes, shift, res, m).r);
  const cycle = bassCycle(low, beat);
  const perBar = cycleBar(cycle?.beats ?? 0) ?? (score(3) > score(4) ? 3 : 4);
  const offset = cycle && perBar ? cycle.down : shift + accents(on, shift, beat, perBar).ph * beat;
  return {beat, perBar, offset, note: perBar % 3 && perBar % 4 ? 8 : 4, guessed: true};
}

interface Cycle {
  beats: number;
  down: number;
  fit: number;
}

/** The part's shortest gap cycle of 2-16 whole beats that holds for 3/4 of it. */
function partCycle(ticks: number[], beat: number): Cycle | null {
  const t = [...new Set(ticks)];
  const gaps = t.slice(1, 200).map((x, i) => x - t[i]);
  if (gaps.length < 12) return null;
  for (let p = 1; p <= 8; p++) {
    const span = gaps.slice(0, p).reduce((a, b) => a + b, 0);
    if (span % beat || span < 2 * beat || span > 16 * beat) continue;
    let same = 0;
    for (let i = p; i < gaps.length; i++) if (gaps[i] === gaps[i - p]) same++;
    const fit = same / (gaps.length - p);
    if (fit >= 0.75) return {beats: span / beat, down: t[0], fit};
  }
  return null;
}

/** A low part repeating one rhythm gives the bar. The part's first note is taken as a downbeat. */
function bassCycle(low: Map<number, number[]>, beat: number): {beats: number; down: number} | null {
  let best: Cycle | null = null;
  for (const ticks of low.values()) {
    const c = partCycle(ticks, beat);
    if (c && (!best || c.fit > best.fit + 0.05)) best = c;
  }
  return best;
}
