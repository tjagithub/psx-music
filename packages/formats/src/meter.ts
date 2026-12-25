import {BarMap, type Section} from "./bars";
import {BAR, LOOP_END, LOOP_START, NOTE_ON, type Sequence, TEMPO} from "./seq";

/** Bars for the ruler, in ticks: beat length, beats per bar, and the tick of a downbeat. */
export interface Meter {
  beat: number;
  perBar: number;
  offset: number;
  /** The time signature's lower number, for its name. */
  note: number;
  /** True when guessed from the notes; false when the file gives a time signature. */
  guessed: boolean;
  /** The song's own bars, when it names their lengths; beat to offset then give the commonest. */
  sections?: Section[];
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

/** How late a song's notes are against its bar events: up to half a sixteenth. */
export function barLead(seq: Sequence): number {
  const {on} = onsets(seq);
  const lead = on.length > 0 ? leadIn(on, seq.resolution) : 0;
  return lead <= seq.resolution / 8 ? lead : 0;
}

/** True for a song whose only bar event is the driver's default 4/4: it may be in any meter. */
function defaultBars(seq: Sequence): boolean {
  const bars = seq.events.filter((e) => e.kind === BAR);
  return bars.length === 1 && bars[0].a === seq.resolution * 4;
}

/** Whether the song's loop is a whole number of bars of this length, to within a 32nd. */
function loopFits(seq: Sequence, bar: number): boolean {
  let tick = 0;
  let start = -1;
  for (const e of seq.events) {
    tick += e.delta;
    if (e.kind === LOOP_START) start = tick;
    if (e.kind === LOOP_END) break;
  }
  const len = tick - start;
  return start >= 0 && Math.abs(len - Math.round(len / bar) * bar) <= seq.resolution / 8;
}

/** True when a guessed bar doesn't fit the loop and the driver's default 4/4 does. */
const needsFour = (seq: Sequence, bar: number): boolean =>
  defaultBars(seq) && !loopFits(seq, bar) && loopFits(seq, seq.resolution * 4);

/** The meter of a song that names its bar lengths. */
function ownMeter(seq: Sequence): Meter | null {
  if (!seq.events.some((e) => e.kind === BAR) || defaultBars(seq)) return null;
  const map = new BarMap(seq.resolution, barLead(seq));
  let tick = 0;
  for (const e of seq.events) {
    tick += e.delta;
    if (e.kind === BAR) map.set(tick, e.a);
  }
  const sections = map.sections();
  const spans = new Map<number, number>();
  sections.forEach((s, i) => {
    const span = (sections[i + 1]?.tick ?? tick) - s.tick;
    spans.set(s.len, (spans.get(s.len) ?? 0) + span);
  });
  const len = [...spans].sort((a, b) => b[1] - a[1])[0][0];
  const note = [4, 8, 16].find((n) => (len * n) % (seq.resolution * 4) === 0) ?? 16;
  const beat = (seq.resolution * 4) / note;
  const offset = (sections.find((s) => s.len === len)?.tick ?? 0) % len;
  return {beat, perBar: len / beat, offset, note, guessed: false, sections};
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
    if (e.a >= 50) continue;
    const part = low.get(e.ch);
    if (part) part.push(tick);
    else low.set(e.ch, [tick]);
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
const UNEVEN = new Set([5, 7, 11, 13]);

/** Beats per bar that a bass cycle of n beats settles, or null when it doesn't. */
function cycleBar(n: number): number | null {
  if (n && n % 12 && n % 4 === 0) return 4;
  if (n && n % 12 && n % 3 === 0) return 3;
  if (UNEVEN.has(n)) return n;
  return n === 10 || n === 14 ? n / 2 : null;
}

/** Ticks in a beat: half or double the resolution when that beat would be too long or short. */
function beatTicks(res: number, tempo: number): number {
  const secPerRes = tempo / 1e6;
  if (secPerRes > MAX_BEAT_SEC) return res / 2;
  return secPerRes < MIN_BEAT_SEC ? res * 2 : res;
}

// Sony SEQ headers and KDT1 songs give the signature; other formats don't, so it guesses 3 or 4 beats from which
// downbeats carry the most note weight (bass notes count most).
export function meterOf(seq: Sequence): Meter {
  const known = headerMeter(seq) ?? ownMeter(seq);
  if (known) return known;
  const res = seq.resolution;
  const {on, low, tempo} = onsets(seq);
  const beat = beatTicks(res, tempo);
  if (on.length < 8) return {beat, perBar: 4, offset: 0, note: 4, guessed: true};
  const shift = leadIn(on, beat);
  // the low notes alone mark bars better than the melody; all notes when there are few
  const lows = on.filter((n) => n.low);
  const notes = lows.length >= 16 ? lows : on;
  const score = (m: number) =>
    Math.max(accents(notes, shift, res / 2, m * 2).r, accents(notes, shift, res, m).r);
  const cycle = bassCycle(low, beat);
  const heard = cycleBar(cycle?.beats ?? 0) ?? (score(3) > score(4) ? 3 : 4);
  const wrong = needsFour(seq, heard * beat);
  const perBar = wrong ? 4 : heard;
  const offset = cycle && !wrong ? cycle.down : shift + accents(on, shift, beat, perBar).ph * beat;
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
