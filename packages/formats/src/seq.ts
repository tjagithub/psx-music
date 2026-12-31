import {ascii, u16be, u24be, u32be} from "@psx/disc/bytes";

// Sony SEQ ("pQES" v1) and SEP (v0, several sequences): a MIDI-like single track stream.
export const NOTE_ON = 0;
export const NOTE_OFF = 1;
export const CC = 2;
export const PROGRAM = 3;
export const BEND = 4;
export const TEMPO = 5;
export const LOOP_START = 6;
export const LOOP_END = 7;
export const END = 8;
export const NOP = 9;
/** A = ADSR field (see ADSR_* in sequencer), b = value; applies to the channel's next notes. */
export const ADSR = 10;
/** ADSR field that drops the sounding notes' slow releases to rate 7 (Konami's end of a step). */
export const RELEASE_CUT = 6;
/** ADSR fields with libspu's mode numbers (1 and 5 rise, 3 and 7 fall; 5 and 7 are exponential). */
export const [ATTACK_MODE, SUSTAIN_MODE, RELEASE_MODE] = [7, 8, 9];
/** Driver LFO (AKAO): a = LFO_VIB/TREM/PAN · 8 + LFO_* field, b = value; see player/driver-lfo. */
export const LFO = 11;
/**
 * The channel's next note-off and note-on slur: the sounding voice takes the new pitch without a
 * new key on.
 */
export const SLUR = 12;
/**
 * AKAO pitch slide of the channel's held note, from the pitch it has to its note + a semitones
 * (summed per note) over b song ticks.
 */
export const GLIDE = 13;
/** The channel's volume and pan reach its sounding notes (`latched` songs: only then). */
export const REFRESH = 14;
/** Edits a tone of the channel's program (KCET): a = tone (16 = all) * 32 + field, b = value. */
export const TONE_EDIT = 15;
/** A bar starts, and bars are a ticks long from here. */
export const BAR = 16;
/** The song sets the reverb depth register to a. Only songs that change it have these events. */
export const REVERB_DEPTH = 17;
export const LFO_VIB = 0;
export const LFO_TREM = 1;
export const LFO_PAN = 2;
/** Konami's random pitch LFO (MGS), beside the vibrato one. */
export const LFO_RDM = 3;
/**
 * LFO fields: off, on (b = wave), rate (driver ticks a step), delay (song ticks), depth (raw),
 * depth slide (len · 0x10000 + depth).
 */
export const [LFO_OFF, LFO_ON, LFO_RATE, LFO_DELAY, LFO_DEPTH, LFO_SLIDE] = [0, 1, 2, 3, 4, 5];
/** Fade-in step of an FFT wave: it starts at step/256 of its height; 256 = none. */
export const LFO_RAMP = 6;

/**
 * Kind-specific: note/vel, controller/value, program, bend (-8192..8191), tempo (us/quarter), loop
 * count.
 */
export interface SeqEvent {
  delta: number;
  kind: number;
  ch: number;
  a: number;
  b: number;
}

export interface Sequence {
  resolution: number;
  tempo: number;
  beats: number;
  /** Note value of the time signature's beat (4 = quarter, 8 = eighth), when the file gives one. */
  beatNote?: number;
  events: SeqEvent[];
  /** Source events the parser left out, counted by opcode or name. */
  skipped?: Record<string, number>;
  byteLength: number;
  /**
   * Volumes and velocities scale amplitude linearly (driver formats) instead of libsnd's square
   * law.
   */
  linear?: boolean;
  /** One hardware voice per channel: a new note cuts whatever the channel still sounds. */
  mono?: boolean;
  /** Level of both sides for each CC 10 value, 1 at centre, when the driver's pan boosts the sides. */
  panLevel?: number[];
  /** Left and right level for each CC 10 value, for a driver with its own pan curve. */
  panSides?: [left: number[], right: number[]];
  /** Extra amplitude factor for the whole song (driver master volume, headroom). */
  gain?: number;
  /** Reverb the game code sets for this driver: libspu mode and depth register. */
  reverb?: {type: number; depth: number};
  /** Instruments the song defines itself from the bank's programs, by program number. */
  instruments?: Record<number, SongRegion[]>;
  /** Crystal Dynamics' mix: pan falls with the square, CC 7/10/11 reach sounding notes on REFRESH. */
  latched?: boolean;
  /** Konami's KCET driver: player/kcet.ts runs its LFOs, slides, mono mode and tone edits. */
  kcet?: boolean;
  /** Rate of the driver's LFO tick, when it isn't the 60 Hz VBlank. */
  driverHz?: number;
  /** Rate the sound chip runs envelopes and reverb at, when it isn't the PS1's 44100 Hz. */
  spuHz?: number;
}

/** A key range of a song-defined instrument: a copy of a bank program's first tone. */
export interface SongRegion {
  prog: number;
  min: number;
  max: number;
  /** Plays the sample as this key whatever note is played (drum kits). */
  key?: number;
  /** The copied tone's, when not given. */
  vol?: number;
  pan?: number;
  /** Bytes into the sample that playback starts at. */
  skip?: number;
  reverb?: boolean;
  /** Attack rate, sustain rate, sustain mode bits, release rate. */
  adsr?: [number, number, number, number];
}

const MAX_EVENTS = 400000;

interface Stream {
  events: SeqEvent[];
  end: number;
  notes: number;
  terminated: boolean;
}

function varlen(d: Uint8Array, p: number, end: number): [number, number] | null {
  let v = 0;
  for (let n = 0; n < 4; n++) {
    if (p >= end) return null;
    const b = d[p++];
    v = (v << 7) | (b & 0x7f);
    if (!(b & 0x80)) return [v, p];
  }
  return null;
}

/** One event read off a stream; next is where the following delta starts. */
interface Msg {
  kind: number;
  ch: number;
  a: number;
  b: number;
  next: number;
  /** A two-byte channel message: the event limit is checked after these. */
  two?: boolean;
}

const msg = (next: number, kind: number, ch = 0, a = 0, b = 0): Msg => ({kind, ch, a, b, next});

/** The meta event whose type byte is at p. */
function metaEvent(d: Uint8Array, p: number, end: number, sony: boolean): Msg | null {
  if (p >= end) return null;
  const type = d[p++];
  if (type === 0x2f) return msg(!sony && d[p] === 0 ? p + 1 : p, END);
  if (sony) {
    if (type !== 0x51 || p + 3 > end) return null;
    const t = u24be(d, p);
    return t ? msg(p + 3, TEMPO, 0, t) : null;
  }
  const lv = varlen(d, p, end);
  if (!lv) return null;
  const [len, at] = lv;
  if (type === 0x51 && len === 3 && at + 3 <= end) return msg(at + len, TEMPO, 0, u24be(d, at));
  return msg(at + len, NOP);
}

/** Sony streams have no sysex events; standard MIDI ones are skipped. */
function sysexEvent(d: Uint8Array, p: number, end: number, sony: boolean): Msg | null {
  const lv = sony ? null : varlen(d, p, end);
  return lv ? msg(lv[1] + lv[0], NOP) : null;
}

function twoByteEvent(hi: number, ch: number, a: number, v: number, next: number): Msg {
  if (hi === 0x90 && v) return msg(next, NOTE_ON, ch, a, v);
  if (hi === 0x90 || hi === 0x80) return msg(next, NOTE_OFF, ch, a);
  if (hi === 0xb0) return msg(next, CC, ch, a, v);
  if (hi === 0xe0) return msg(next, BEND, ch, ((v << 7) | a) - 8192);
  return msg(next, NOP, ch, a, v);
}

/** The channel message with status c whose data starts at p. */
function channelEvent(d: Uint8Array, p: number, end: number, c: number): Msg | null {
  if (c >= 0xf0) return null;
  const hi = c & 0xf0;
  const ch = c & 0x0f;
  const two = hi !== 0xc0 && hi !== 0xd0;
  if (p + (two ? 2 : 1) > end) return null;
  const a = d[p++];
  if (a & 0x80) return null;
  if (!two) return msg(p, hi === 0xc0 ? PROGRAM : NOP, ch, a);
  const v = d[p++];
  if (v & 0x80) return null;
  return {...twoByteEvent(hi, ch, a, v, p), two};
}

function readMsg(d: Uint8Array, p: number, end: number, c: number, sony: boolean): Msg | null {
  if (c === 0xff) return metaEvent(d, p, end, sony);
  if (c === 0xf0 || c === 0xf7) return sysexEvent(d, p, end, sony);
  return channelEvent(d, p, end, c);
}

/** The event at p, after its delta; the status byte may be left out. */
function readEvent(
  d: Uint8Array,
  p: number,
  end: number,
  status: number,
  sony: boolean,
): (Msg & {status: number}) | null {
  const running = !(d[p] & 0x80);
  const c = running ? status : d[p];
  if (!c) return null;
  const m = readMsg(d, running ? p : p + 1, end, c, sony);
  // libsnd keeps 0xff as running status too (MON_DAI.EXE 0x8007625c), so a bare 51 is a tempo
  return m && Object.assign(m, {status: sony || c < 0xf0 ? c : status});
}

// Sony SEQ writes meta events without the length byte ("FF 51 tt tt tt", "FF 2F");
// sony=false parses standard MIDI meta/sysex events instead.
function parseStream(d: Uint8Array, o: number, end: number, sony: boolean): Stream | null {
  const events: SeqEvent[] = [];
  let p = o;
  let status = 0;
  let notes = 0;
  while (p < end) {
    const dv = varlen(d, p, end);
    if (!dv) return null;
    const delta = dv[0];
    p = dv[1];
    if (p >= end) break;
    const m = readEvent(d, p, end, status, sony);
    if (!m) return null;
    status = m.status;
    events.push({delta, kind: m.kind, ch: m.ch, a: m.a, b: m.b});
    p = m.next;
    if (m.kind === END) return {events, end: p, notes, terminated: true};
    if (m.kind === NOTE_ON) notes++;
    if (m.two && events.length > MAX_EVENTS) return null;
  }
  return {events, end: p, notes, terminated: false};
}

/** NRPN 99=20 / 99=30 are libsnd loop start/end; the data entry (CC 6) after the start is the count. */
export function normalizeLoops(ev: SeqEvent[]): void {
  for (let i = 0; i < ev.length; i++) {
    const e = ev[i];
    if (e.kind !== CC || e.a !== 99 || (e.b !== 20 && e.b !== 30)) continue;
    const n = ev[i + 1];
    const count = n && n.kind === CC && n.a === 6 ? n.b : 0;
    if (n && n.kind === CC && n.a === 6) n.kind = NOP;
    e.kind = e.b === 20 ? LOOP_START : LOOP_END;
    e.a = count;
  }
}

// The reverb a song sets: NRPN 16/15 = libspu mode, 16/16 = depth (later ones: events).
// From MON_DAI.EXE (SLPM-80320): 0x800745e4, 0x80074614, depth maths at 0x80077704.
function songReverb(ev: SeqEvent[]): Sequence["reverb"] {
  const nrpn = new Map<number, [msb: number, lsb: number]>();
  let type: number | undefined;
  const depths: SeqEvent[] = [];
  for (const e of ev) {
    if (e.kind !== CC) continue;
    const [msb, lsb] = nrpn.get(e.ch) ?? [-1, -1];
    if (e.a === 99) nrpn.set(e.ch, [e.b, lsb]);
    else if (e.a === 98) nrpn.set(e.ch, [msb, e.b]);
    else if (e.a !== 6 || msb !== 16) continue;
    else if (lsb === 15 && e.b < 10) type ??= e.b;
    else if (lsb === 16) depths.push(e);
  }
  if (type === undefined || depths.length === 0) return undefined;
  return {type, depth: timedDepths(depths)};
}

/** Returns the first of the depth controllers, and makes them depth events if they differ. */
function timedDepths(found: SeqEvent[]): number {
  const depths = found.map((e) => Math.floor((e.b * 0x7fff) / 127));
  if (new Set(depths).size > 1)
    for (const [i, e] of found.entries())
      Object.assign(e, {kind: REVERB_DEPTH, a: depths[i], b: 0});
  return depths[0];
}

function pickStream(d: Uint8Array, o: number, end: number, strict: boolean): Stream | null {
  const cands = [parseStream(d, o, end, true), parseStream(d, o, end, false)].filter(
    (s): s is Stream => !!s && s.notes > 0 && (s.terminated || !strict),
  );
  cands.sort((a, b) => Number(b.terminated) - Number(a.terminated) || b.notes - a.notes);
  return cands[0] ?? null;
}

function build(
  s: Stream,
  o: number,
  resolution: number,
  tempo: number,
  beats: number,
  den: number,
): Sequence {
  normalizeLoops(s.events);
  const beatNote = den >= 1 && den <= 5 ? 1 << den : undefined;
  const seq: Sequence = {
    resolution,
    tempo,
    beats,
    beatNote,
    events: s.events,
    byteLength: s.end - o,
  };
  const reverb = songReverb(s.events);
  // left out when absent, so other songs' results stay the same
  if (reverb) seq.reverb = reverb;
  return seq;
}

const plausible = (res: number, tempo: number): boolean =>
  res > 0 && res <= 3840 && tempo >= 20000 && tempo <= 8000000;

/** Parses a SEQ or SEP at o. strict requires an end-of-track marker. */
export function parseSeq(d: Uint8Array, o = 0, strict = true): Sequence[] {
  if (ascii(d, o, 4) !== "pQES" || o + 15 > d.length) return [];
  if (u32be(d, o + 4) === 1) {
    const res = u16be(d, o + 8);
    const tempo = u24be(d, o + 10);
    if (!plausible(res, tempo)) return [];
    const s = pickStream(d, o + 15, d.length, strict);
    return s ? [build(s, o, res, tempo, d[o + 13], d[o + 14])] : [];
  }
  if (u16be(d, o + 4) !== 0) return [];
  const out: Sequence[] = [];
  let p = o + 6;
  while (p + 13 <= d.length && out.length < 64) {
    const res = u16be(d, p + 2);
    const tempo = u24be(d, p + 4);
    const size = u32be(d, p + 9);
    if (!plausible(res, tempo) || size === 0 || p + 13 + size > d.length) break;
    const s = pickStream(d, p + 13, p + 13 + size, false);
    if (!s) break;
    out.push(build(s, p, res, tempo, d[p + 7], d[p + 8]));
    p += 13 + size;
  }
  return out;
}
