// A song's notes as text: one section per channel, placed on a bar:beat:tick grid.
import type {Section} from "@psx/formats/bars";
import type {Meter} from "@psx/formats/meter";
import {
  END,
  LOOP_END,
  LOOP_START,
  NOTE_OFF,
  NOTE_ON,
  PROGRAM,
  type SeqEvent,
  type Sequence,
  TEMPO,
} from "@psx/formats/seq";

/** Ticks: a downbeat of bar 1, bar lengths from there (the last repeats) and the beat length. */
export interface Grid {
  title: string;
  first: number;
  bars: number[];
  beat: number;
  /** The song's own bars, used instead of first and bars. */
  sections?: Section[];
}

/** A one-meter grid, moved back by whole bars so the song does not start at a negative bar. */
export function gridOf(title: string, {beat, perBar, offset, sections}: Meter): Grid {
  const bar = perBar * beat;
  return {title, first: offset % bar, bars: [bar], beat, sections};
}

const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const noteName = (n: number) => NAMES[((n % 12) + 12) % 12] + (Math.floor(n / 12) - 1);
const bpm = (usPerQuarter: number) => (60e6 / usPerQuarter).toFixed(1);

const place = (bar: number, r: number, beat: number): string =>
  [bar, Math.floor(r / beat) + 1, String(r % beat).padStart(3, "0")].join(":");

function position(t: number, {first, bars, beat, sections}: Grid): string {
  if (sections?.length) {
    const s = sections.filter((x) => x.tick <= t).at(-1) ?? sections[0];
    const k = Math.floor((t - s.tick) / s.len);
    return place(s.bar + k, t - s.tick - k * s.len, beat);
  }
  let bar = 1;
  let start = first;
  for (; bar < bars.length && t >= start + bars[bar - 1]; bar++) start += bars[bar - 1];
  // Whole bars of this length: more of the last one, or bars before the first (then negative).
  const more = Math.floor((t - start) / bars[bar - 1]);
  return place(bar + more, t - start - more * bars[bar - 1], beat);
}

interface Note {
  t: number;
  sec: number;
  ch: number;
  key: number;
  vel: number;
  prog: number;
  len?: number;
}

/** The marker line an event adds, after its position; tempo is the one in force before it. */
function markText(e: SeqEvent, tempo: number, sec: number): string | undefined {
  if (e.kind === TEMPO) return e.a === tempo ? undefined : "  tempo " + bpm(e.a) + " bpm";
  if (e.kind === LOOP_START) return "  loop start";
  if (e.kind === LOOP_END) return "  loop end";
  return e.kind === END ? "  end (" + sec.toFixed(1) + " s)" : undefined;
}

function read(seq: Sequence, grid: Grid): {notes: Note[]; marks: string[]} {
  const notes: Note[] = [];
  const marks: string[] = [];
  const open = new Map<string, Note[]>();
  const prog = Array.from({length: 32}, () => 0);
  let tick = 0;
  let sec = 0;
  let tempo = seq.tempo;
  for (const e of seq.events) {
    tick += e.delta;
    sec += (e.delta * tempo) / seq.resolution / 1e6;
    const key = e.ch + ":" + e.a;
    const mark = markText(e, tempo, sec);
    if (mark !== undefined) marks.push(position(tick, grid) + mark);
    if (e.kind === PROGRAM) prog[e.ch] = e.a;
    else if (e.kind === TEMPO) tempo = e.a;
    else if (e.kind === NOTE_ON) {
      const n = {t: tick, sec, ch: e.ch, key: e.a, vel: e.b, prog: prog[e.ch]};
      notes.push(n);
      const held = open.get(key);
      if (held) held.push(n);
      else open.set(key, [n]);
    } else if (e.kind === NOTE_OFF) {
      const n = open.get(key)?.shift();
      if (n) n.len = tick - n.t;
    }
  }
  return {notes, marks};
}

const row = (n: Note, grid: Grid) =>
  [
    position(n.t, grid).padEnd(10),
    n.sec.toFixed(2).padStart(8),
    noteName(n.key).padEnd(4),
    String(n.len ?? "held").padStart(8),
    String(n.vel).padStart(12),
  ].join("  ");

export function transcript(seq: Sequence, grid: Grid): string {
  const {notes, marks} = read(seq, grid);
  const channels = [...new Set(notes.map((n) => n.ch))].sort((a, b) => a - b);
  const sections = channels.flatMap((ch) => {
    const own = notes.filter((n) => n.ch === ch);
    const programs = [...new Set(own.map((n) => n.prog))].join(", ");
    return [
      "",
      "CHANNEL " + (ch + 1) + "  program " + programs + "  (" + own.length + " notes)",
      "position    seconds  note  length(ticks)  velocity",
      ...own.map((n) => row(n, grid)),
    ];
  });
  return [
    grid.title,
    "Start tempo " + bpm(seq.tempo) + " bpm, " + seq.resolution + " ticks per quarter.",
    "Position is bar:beat:tick on the chosen bar grid, which may be a guess. Middle C is C4.",
    "Notes are MIDI keys as written; the sample each one triggers may sound in another octave.",
    "Pitch bends are not listed. Loops are written once, not repeated.",
    "",
    "MARKERS",
    ...marks,
    ...sections,
    "",
  ].join("\n");
}
