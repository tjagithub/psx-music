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
import {makeTone, type Program, sampleSpans} from "./vab";

/**
 * Concise-ignore: undocumented format, the layout notes are the reference. Block: u32 header size,
 * u32 sample body size, u32 0, "SShd", u32 program table offset, u32 velocity table offset, u32 LFO
 * table offset (u16 highest wave, u16 offsets from the table, 64-byte waves). Program table: u16 highest
 * program, then u16 offsets from the table (0xffff = none). Program: tones-1 (bit 7: layered),
 * volume, pan, 0, 12, 3 more bytes. Tone: min, max, root, s8 fine (1/16 semitone), u16 sample/8,
 * ADSR1, ADSR2, 0, vol, pan, bend range, LFO waveform, flags (0x80 reverb, 0x20 vibrato).
 */
export function parseSShd(d: Uint8Array, o: number): DriverBank | null {
  if (o + 0x20 > d.length || u32(d, o + 8) !== 0 || u32(d, o + 12) !== 0x64685353) return null;
  const hdr = u32(d, o);
  const body = u32(d, o + 4);
  const pt = u32(d, o + 16);
  if (hdr > d.length - o || body === 0 || body > 0x80000 || pt + 2 > hdr) return null;
  const tbl = o + pt;
  const max = u16(d, tbl);
  if (max > 255 || pt + 2 + 2 * (max + 1) > hdr) return null;
  const programs: (Program | null)[] = Array.from({length: 256}, () => null);
  const addrs = new Map<number, number>();
  for (let p = 0; p <= max; p++) {
    const po = u16(d, tbl + 2 + 2 * p);
    if (po === 0xffff) continue;
    const pr = tbl + po;
    // A first byte of ff marks a drum kit: one tone per key from header byte 6 to 7, ff-filled when unused.
    const kit = d[pr] === 0xff;
    const first = kit ? d[pr + 6] : 0;
    const n = kit ? d[pr + 7] - first + 1 : (d[pr] & 0x7f) + 1;
    if (n < 1 || pr + 8 + n * 16 > o + hdr) return null;
    const tones = [];
    for (let i = 0; i < n; i++) {
      const t = pr + 8 + i * 16;
      if (kit && u16(d, t + 4) === 0xffff) continue;
      const addr = u16(d, t + 4) * 8;
      const key = kit ? first + i : -1;
      if ((!kit && d[t] > d[t + 1]) || d[t + 2] > 127 || addr >= body) return null;
      if (!addrs.has(addr)) addrs.set(addr, 0);
      tones.push({t, addr, key});
    }
    programs[p] = {
      index: p,
      mvol: d[pr + 1] & 0x7f,
      prior: 0,
      mode: 0,
      mpan: d[pr + 2] & 0x7f,
      tones: tones.map(({t, addr, key}) =>
        makeTone({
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
          prog: p,
        }),
      ),
    };
  }
  const starts = [...addrs.keys()].sort((a, b) => a - b);
  if (!starts.length) return null;
  starts.forEach((a, i) => addrs.set(a, i + 1));
  for (const p of programs) for (const t of p?.tones ?? []) t.vag = addrs.get(t.vag) ?? 0;
  const lfo: Uint8Array[] = [];
  const wt = u32(d, o + 0x18);
  if (wt >= 0x20 && wt + 2 <= hdr && u16(d, o + wt) <= 16) {
    for (let k = 0; k <= u16(d, o + wt); k++) {
      const w = o + wt + u16(d, o + wt + 2 + 2 * k);
      lfo.push(w + 64 <= o + hdr ? d.slice(w, w + 64) : new Uint8Array(64).fill(0x80));
    }
  }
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

const MAX_EVENTS = 400000;
/** Used when the scan finds no setup in the game's code: Ape Escape's Studio Large at depth 10. */
const GAME_REVERB = {type: 4, depth: 0x0a00};

/**
 * Concise-ignore: undocumented format, the layout notes are the reference. Preheader: u16 ?, u16
 * ticks per quarter, u32 bpm, u32 0, "SSsq"; then 16 channel entries (program, volume, pan) and
 * MIDI events with the delta after each event. ff 51 = u16 bpm.
 */
export function parseSSsq(d: Uint8Array, o: number, end = d.length): Sequence | null {
  if (o + 16 + 256 > end || u32(d, o + 8) !== 0 || u32(d, o + 12) !== 0x71735353) return null;
  const ppq = u16(d, o + 2);
  const bpm = u32(d, o + 4);
  if (ppq < 24 || ppq > 1920 || bpm < 20 || bpm > 400) return null;
  const ev: SeqEvent[] = [];
  let delta = 0;
  const push = (kind: number, ch: number, a: number, b = 0) => {
    ev.push({delta, kind, ch, a, b});
    delta = 0;
  };
  for (let c = 0; c < 16; c++) {
    const e = o + 16 + c * 16;
    if (d[e + 2] === 0xff) continue;
    push(PROGRAM, c, d[e + 2]);
    push(CC, c, 7, d[e + 3] & 0x7f);
    push(CC, c, 10, d[e + 4] & 0x7f);
  }
  let p = o + 16 + 256;
  let run = 0;
  let done = false;
  while (p < end && !done && ev.length < MAX_EVENTS) {
    let s = d[p];
    if (s < 0x80) s = run;
    else p++;
    run = s;
    const ch = s & 15;
    switch (s & 0xf0) {
      case 0x80:
        push(NOTE_OFF, ch, d[p]);
        p += 2;
        break;
      case 0x90:
        push(d[p + 1] ? NOTE_ON : NOTE_OFF, ch, d[p], d[p + 1]);
        p += 2;
        break;
      case 0xa0:
        p += 2;
        break;
      case 0xb0:
        push(CC, ch, d[p], d[p + 1]);
        p += 2;
        break;
      case 0xc0:
        push(PROGRAM, ch, d[p++]);
        break;
      case 0xd0:
        p++;
        break;
      case 0xe0:
        push(BEND, ch, (d[p++] - 64) * 128);
        break;
      default:
        if (s !== 0xff) return null;
        if (d[p] === 0x2f) {
          push(END, 0, 0);
          done = true;
        } else if (d[p] === 0x51) {
          push(TEMPO, 0, Math.round(60e6 / Math.max(1, u16(d, p + 1))));
          p += 3;
        } else return null;
    }
    let v = 0;
    do v = (v << 7) | (d[p] & 0x7f);
    while (d[p++] & 0x80 && p < end);
    delta += v;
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
