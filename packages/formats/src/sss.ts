// Sony first-party sound driver used by Ape Escape and others: "SShd" instrument banks
// and "SSsq" MIDI-like sequences. Worked out from the game data; no public reference.
import {u16, u32} from "@psx/disc/bytes";
import type {DriverBank} from "./fft";
import {
  BEND,
  CC,
  END,
  NOP,
  NOTE_OFF,
  NOTE_ON,
  normalizeLoops,
  PROGRAM,
  type SeqEvent,
  type Sequence,
  TEMPO,
} from "./seq";
import {makeTone, type Program, sampleSpans, type Tone} from "./vab";

/** Where a tone's record is, its sample offset, and the key it plays in a drum kit (else -1). */
interface ToneAt {
  t: number;
  addr: number;
  key: number;
}

/** A drum kit's first key and size, or a program's tone count. */
function toneRange(d: Uint8Array, pr: number): {kit: boolean; first: number; n: number} {
  // A first byte of ff marks a drum kit: one tone per key from header byte 6 to 7, ff-filled when unused.
  const kit = d[pr] === 0xff;
  const first = kit ? d[pr + 6] : 0;
  return {kit, first, n: kit ? d[pr + 7] - first + 1 : (d[pr] & 0x7f) + 1};
}

/** The tones of the program at pr; null when one is implausible. Samples are noted in addrs. */
function programTones(
  d: Uint8Array,
  pr: number,
  hdrEnd: number,
  body: number,
  addrs: Map<number, number>,
): ToneAt[] | null {
  const {kit, first, n} = toneRange(d, pr);
  if (n < 1 || pr + 8 + n * 16 > hdrEnd) return null;
  const tones: ToneAt[] = [];
  for (let i = 0; i < n; i++) {
    const t = pr + 8 + i * 16;
    if (kit && u16(d, t + 4) === 0xffff) continue;
    const addr = u16(d, t + 4) * 8;
    const key = kit ? first + i : -1;
    if ((!kit && d[t] > d[t + 1]) || d[t + 2] > 127 || addr >= body) return null;
    if (!addrs.has(addr)) addrs.set(addr, 0);
    tones.push({t, addr, key});
  }
  return tones;
}

function sshdTone(d: Uint8Array, {t, addr, key}: ToneAt, prog: number): Tone {
  return makeTone({
    vag: addr,
    min: key < 0 ? d[t] : key,
    max: key < 0 ? d[t + 1] : key,
    center: d[t + 2],
    shift: ((d[t + 3] << 24) >> 24) * 8,
    adsr1: u16(d, t + 6),
    adsr2: u16(d, t + 8),
    vol: d[t + 11] & 0x7f,
    pan: d[t + 12] & 0x7f,
    pbmin: d[t + 13],
    pbmax: d[t + 13],
    mode: d[t + 15] & 0x80 ? 4 : 0,
    ...(d[t + 15] & 0x20 ? {lfo: d[t + 14]} : {}),
    prog,
  });
}

/** Programs 0..max of the table at tbl; null when one is implausible. */
function shdPrograms(
  d: Uint8Array,
  tbl: number,
  max: number,
  hdrEnd: number,
  body: number,
  addrs: Map<number, number>,
): (Program | null)[] | null {
  const programs: (Program | null)[] = Array.from({length: 256}, () => null);
  for (let p = 0; p <= max; p++) {
    const po = u16(d, tbl + 2 + 2 * p);
    if (po === 0xffff) continue;
    const pr = tbl + po;
    const tones = programTones(d, pr, hdrEnd, body, addrs);
    if (!tones) return null;
    programs[p] = {
      index: p,
      mvol: d[pr + 1] & 0x7f,
      prior: 0,
      mode: 0,
      mpan: d[pr + 2] & 0x7f,
      tones: tones.map((at) => sshdTone(d, at, p)),
    };
  }
  return programs;
}

/** The vibrato waves; one past the header reads as flat. */
function lfoWaves(d: Uint8Array, o: number, hdr: number): Uint8Array[] {
  const lfo: Uint8Array[] = [];
  const wt = u32(d, o + 0x18);
  if (wt >= 0x20 && wt + 2 <= hdr && u16(d, o + wt) <= 16) {
    for (let k = 0; k <= u16(d, o + wt); k++) {
      const w = o + wt + u16(d, o + wt + 2 + 2 * k);
      lfo.push(w + 64 <= o + hdr ? d.slice(w, w + 64) : new Uint8Array(64).fill(0x80));
    }
  }
  return lfo;
}

/**
 * Concise-ignore: undocumented format, the layout notes are the reference. Block: u32 header size,
 * u32 sample body size, u32 0, "SShd", u32 program table offset, u32 velocity table offset, u32 LFO
 * table offset (u16 highest wave, u16 offsets from the table, 64-byte waves). Program table: u16
 * highest program, then u16 offsets from the table (0xffff = none). Program: tones-1 (bit 7:
 * layered), volume, pan, 0, 12, 3 more bytes. Tone: min, max, root, s8 fine (1/16 semitone), u16
 * sample/8, ADSR1, ADSR2, 0, vol, pan, bend range, LFO waveform, flags (0x80 reverb, 0x20
 * vibrato).
 */
export function parseSShd(d: Uint8Array, o: number): DriverBank | null {
  const header = shdHeader(d, o);
  if (!header) return null;
  const {hdr, body, tbl, max} = header;
  const addrs = new Map<number, number>();
  const programs = shdPrograms(d, tbl, max, o + hdr, body, addrs);
  if (!programs) return null;
  const starts = [...addrs.keys()].sort((a, b) => a - b);
  if (starts.length === 0) return null;
  starts.forEach((a, i) => addrs.set(a, i + 1));
  for (const p of programs) for (const t of p?.tones ?? []) t.vag = addrs.get(t.vag) ?? 0;
  const lfo = lfoWaves(d, o, hdr);
  return {
    format: "Sony SShd",
    tag: 0,
    programs,
    vagOffsets: [0, ...starts],
    vagSizes: [0, ...sampleSpans(starts, body)],
    headerSize: hdr,
    bodySize: body,
    lfo,
  };
}

/** The sizes and program table of an SShd header; null unless o starts a plausible one. */
function shdHeader(d: Uint8Array, o: number) {
  if (o + 0x20 > d.length || u32(d, o + 8) !== 0 || u32(d, o + 12) !== 0x64685353) return null;
  const hdr = u32(d, o);
  const body = u32(d, o + 4);
  const pt = u32(d, o + 16);
  if (hdr > d.length - o || body === 0 || body > 0x80000 || pt + 2 > hdr) return null;
  const tbl = o + pt;
  const max = u16(d, tbl);
  if (max > 255 || pt + 2 + 2 * (max + 1) > hdr) return null;
  return {hdr, body, tbl, max};
}

const MAX_EVENTS = 400000;
/** Used when the scan finds no setup in the game's code: Ape Escape's Studio Large at depth 10. */
const GAME_REVERB = {type: 4, depth: 0x0a00};

type Push = (kind: number, ch: number, a: number, b?: number) => void;

/** The 16 channel entries: program, volume and pan of each channel in use. */
function channelSetup(d: Uint8Array, o: number, push: Push): void {
  for (let c = 0; c < 16; c++) {
    const e = o + 16 + c * 16;
    if (d[e + 2] === 0xff) continue;
    push(PROGRAM, c, d[e + 2]);
    push(CC, c, 7, d[e + 3] & 0x7f);
    push(CC, c, 10, d[e + 4] & 0x7f);
  }
}

/** The delta after an event, and where the next event starts. */
function sssWait(d: Uint8Array, p: number, end: number): [number, number] {
  let v = 0;
  do v = ((v << 7) | (d[p] & 0x7f)) >>> 0;
  while (d[p++] & 0x80 && p < end);
  return [v, p];
}

/** Reads the event with status s whose data starts at p: where its delta starts, or null. */
function sssEvent(d: Uint8Array, p: number, s: number, push: Push): number | null {
  const ch = s & 15;
  switch (s & 0xf0) {
    case 0x80:
      push(NOTE_OFF, ch, d[p]);
      return p + 2;
    case 0x90:
      push(d[p + 1] ? NOTE_ON : NOTE_OFF, ch, d[p], d[p + 1]);
      return p + 2;
    case 0xa0:
      return p + 2;
    case 0xb0:
      push(CC, ch, d[p], d[p + 1]);
      return p + 2;
    case 0xc0:
      push(PROGRAM, ch, d[p]);
      return p + 1;
    case 0xd0:
      return p + 1;
    case 0xe0:
      push(BEND, ch, (d[p] - 64) * 128);
      return p + 1;
    default:
      return s === 0xff ? sssMeta(d, p, push) : null;
  }
}

/** Ff 2f ends the song (the byte stays, and reads as a delta); ff 51 sets the tempo. */
function sssMeta(d: Uint8Array, p: number, push: Push): number | null {
  if (d[p] === 0x2f) {
    push(END, 0, 0);
    return p;
  }
  if (d[p] !== 0x51) return null;
  push(TEMPO, 0, Math.round(60e6 / Math.max(1, u16(d, p + 1))));
  return p + 3;
}

/**
 * Concise-ignore: undocumented format, the layout notes are the reference. Preheader: u16 ?, u16
 * ticks per quarter, u32 bpm, u32 0, "SSsq"; then 16 channel entries (program, volume, pan) and
 * MIDI events with the delta after each event. ff 51 = u16 bpm.
 */
export function parseSSsq(d: Uint8Array, o: number, end = d.length): Sequence | null {
  const header = ssqHeader(d, o, end);
  if (!header) return null;
  const {ppq, bpm} = header;
  const ev: SeqEvent[] = [];
  let delta = 0;
  const push = (kind: number, ch: number, a: number, b = 0) => {
    ev.push({delta, kind, ch, a, b});
    delta = 0;
  };
  channelSetup(d, o, push);
  let p = o + 16 + 256;
  let run = 0;
  let done = false;
  while (p < end && !done && ev.length < MAX_EVENTS) {
    const s = d[p] < 0x80 ? run : d[p++];
    run = s;
    const next = sssEvent(d, p, s, push);
    if (next === null) return null;
    done = s === 0xff && d[p] === 0x2f;
    p = next;
    const [wait, after] = sssWait(d, p, end);
    delta += wait;
    p = after;
  }
  if (!done) push(END, 0, 0);
  if (!ev.some((e) => e.kind === NOTE_ON)) return null;
  normalizeLoops(ev);
  // Linear: square-law volume would leave low-velocity parts (pads at 18-20) about 30 dB under the bass.
  // 0.4 (-8 dB) keeps the loudest songs' unclamped peaks near full scale.
  const events = ev.filter((e) => e.kind !== NOP || e.delta);
  return {
    resolution: ppq,
    tempo: Math.round(60e6 / bpm),
    beats: 0,
    events,
    byteLength: p - o,
    linear: true,
    gain: 0.4,
    reverb: GAME_REVERB,
  };
}

/** The resolution and tempo of an SSsq header; null unless o starts a plausible one. */
function ssqHeader(d: Uint8Array, o: number, end: number) {
  if (o + 16 + 256 > end || u32(d, o + 8) !== 0 || u32(d, o + 12) !== 0x71735353) return null;
  const ppq = u16(d, o + 2);
  const bpm = u32(d, o + 4);
  return ppq < 24 || ppq > 1920 || bpm < 20 || bpm > 400 ? null : {ppq, bpm};
}
