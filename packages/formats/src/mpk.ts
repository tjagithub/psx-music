// Square's Parasite Eve 2 music: "hMPK" banks, each followed by its song as a Standard MIDI File
// with driver extensions. Worked out from the game data; no public reference.
import {u16, u32} from "@psx/disc/bytes";
import type {DriverBank} from "./fft";
import {BEND, CC, NOTE_OFF, NOTE_ON, PROGRAM, type Sequence, TEMPO} from "./seq";
import {flatten, type Track, type TrackOut} from "./tracks";
import {makeTone, type Program, sampleSpans} from "./vab";

/** An hMPK block: the bank, plus where its MIDI file and sample body sit (offsets from the block). */
export interface MpkBlock {
  bank: DriverBank;
  songId: number;
  midiOff: number;
  midiSize: number;
  bodyOff: number;
  /** Highest sample end the tones need; past bodySize, the samples live in another bank. */
  needs: number;
  /** End of the tone table (offset from the block). */
  toneEnd: number;
}

/**
 * Concise-ignore: undocumented format, the layout notes are the reference. Header: "hMPK", song id,
 * 0xf0, 0, program count, 3 u16 ?, u16 MIDI size, u32 sample body size, then 4 bytes per program
 * (tone count, ?, volume, pan) and 20 bytes per tone: flags (bit 0 reverb?), pan, 0, volume, root,
 * fine (1/128 semitone), 0, 0, min key, max key, bend down, bend up, ADSR1, ADSR2, u32 sample
 * offset. The MIDI file starts at the next 2048-byte boundary, the samples at the one after it.
 */
export function parseMpk(d: Uint8Array, o: number): MpkBlock | null {
  if (o + 0x14 > d.length || u32(d, o) !== 0x4b504d68) return null;
  const np = d[o + 7];
  const midiSize = u16(d, o + 14);
  const body = u32(d, o + 16);
  const tones = [...Array(np)].reduce((n: number, _, k) => n + d[o + 20 + 4 * k], 0);
  const tbl = o + 20 + 4 * np;
  const tblEnd = tbl + 20 * tones;
  if (np === 0 || tblEnd > d.length || body === 0 || body > 0x80000) return null;
  const midiOff = (tblEnd - o + 2047) & ~2047;
  const programs: (Program | null)[] = Array.from({length: 256}, () => null);
  const addrs = new Map<number, number>();
  let t = tbl;
  let needs = 0;
  for (let p = 0; p < np; p++) {
    const h = o + 20 + 4 * p;
    const list = [];
    for (let k = 0; k < d[h]; k++, t += 20) {
      const addr = u32(d, t + 16);
      if (d[t + 8] > d[t + 9] || d[t + 4] > 0x9f || addr > 0x80000) return null;
      if (!addrs.has(addr)) addrs.set(addr, 0);
      needs = Math.max(needs, addr + 16);
      list.push(
        makeTone({
          vag: addr,
          min: d[t + 8],
          max: d[t + 9],
          center: d[t + 4],
          shift: d[t + 5],
          vol: d[t + 3] & 0x7f,
          pan: d[t + 1] & 0x7f,
          pbmin: d[t + 10] || 2,
          pbmax: d[t + 11] || 2,
          adsr1: u16(d, t + 12),
          adsr2: u16(d, t + 14),
          mode: d[t] & 1 ? 4 : 0,
          prog: p,
        }),
      );
    }
    programs[p] = {
      index: p,
      mvol: d[h + 2] & 0x7f,
      prior: 0,
      mode: 0,
      mpan: d[h + 3] & 0x7f,
      tones: list,
    };
  }
  const starts = [...addrs.keys()].sort((a, b) => a - b);
  starts.forEach((a, i) => addrs.set(a, i + 1));
  for (const p of programs) for (const x of p?.tones ?? []) x.vag = addrs.get(x.vag) ?? 0;
  return {
    bank: {
      format: "Square hMPK",
      tag: d[o + 4],
      programs,
      vagOffsets: [0, ...starts],
      vagSizes: [0, ...sampleSpans(starts, Math.max(body, needs))],
      headerSize: midiOff,
      bodySize: body,
    },
    songId: d[o + 4],
    midiOff,
    midiSize,
    bodyOff: midiOff + ((midiSize + 2047) & ~2047),
    needs,
    toneEnd: tblEnd - o,
  };
}

/** The driver keeps 9 return addresses per track. */
const MAX_CALLS = 9;
const be32 = (d: Uint8Array, p: number) =>
  ((d[p] << 24) | (d[p + 1] << 16) | (d[p + 2] << 8) | d[p + 3]) >>> 0;

/**
 * Song settings that tracks report: NRPN 16/15 = libspu reverb mode, 16/16 = depth (register =
 * value << 8).
 */
interface SongInfo {
  mode: number;
  depth: number;
}

/**
 * One MTrk. Note-off has no velocity byte; f5 hh ll calls the s16 offset from the event's end, f6
 * returns (driver 0x800537dc).
 */
class MidiTrack implements Track {
  tick = 0;
  loopTick = 0;
  jumped = false;
  done = false;
  /**
   * The MIDI channel of the last channel message: several tracks share a channel, and some only
   * carry its controllers.
   */
  ch?: number;
  private p: number;
  private run = 0;
  private loopAt = -1;
  private repeats = 0;
  private countNext = false;
  private msb = -1;
  private lsb = -1;
  private readonly stack: number[] = [];

  constructor(
    private readonly d: Uint8Array,
    start: number,
    private readonly end: number,
    private readonly info: SongInfo,
  ) {
    this.p = start;
  }

  private vl(): number {
    let v = 0;
    let b: number;
    do {
      b = this.d[this.p++];
      v = (v << 7) | (b & 0x7f);
    } while (b & 0x80 && this.p < this.end);
    return v;
  }

  step(out: TrackOut): void {
    const d = this.d;
    if (this.p >= this.end) {
      this.done = true;
      return;
    }
    this.tick += this.vl();
    let s = d[this.p];
    if (s >= 0x80) this.p++;
    else s = this.run;
    if (s < 0xf0) {
      this.run = s;
      this.ch = s & 0x0f;
    }
    const a = d[this.p];
    const b = d[this.p + 1];
    switch (s & 0xf0) {
      case 0x80:
        out.emit(NOTE_OFF, a);
        this.p += 1;
        return;
      case 0x90:
        out.emit(b ? NOTE_ON : NOTE_OFF, a, b);
        this.p += 2;
        return;
      case 0xa0:
        this.p += 2;
        return;
      case 0xb0:
        this.p += 2;
        this.control(out, a, b);
        return;
      case 0xc0:
        out.emit(PROGRAM, a);
        this.p += 1;
        return;
      case 0xd0:
        this.p += 1;
        return;
      case 0xe0:
        out.emit(BEND, ((b << 7) | a) - 8192);
        this.p += 2;
        return;
    }
    if (s === 0xf5) {
      const off = ((d[this.p] << 24) >> 16) | d[this.p + 1];
      this.p += 2;
      if (this.stack.length >= MAX_CALLS) this.done = true;
      this.stack.push(this.p);
      this.p += off;
    } else if (s === 0xf6) {
      const back = this.stack.pop();
      if (back === undefined) this.done = true;
      else this.p = back;
    } else if (s === 0xf0) {
      while (this.p < this.end && d[this.p] !== 0xf7) this.p++;
      this.p++;
    } else if (s === 0xff) {
      const type = d[this.p++];
      const n = this.vl();
      if (type === 0x51 && n === 3)
        out.emit(TEMPO, (d[this.p] << 16) | (d[this.p + 1] << 8) | d[this.p + 2]);
      this.p += n;
      if (type === 0x2f) this.done = true;
    } else this.done = true;
  }

  /**
   * NRPN 99=20 (then data = count, 127 = forever) and 99=30 bracket a loop; other controllers pass
   * through.
   */
  private control(out: TrackOut, n: number, v: number): void {
    if (n === 99 && v === 20) {
      this.loopAt = this.p;
      this.loopTick = this.tick;
      this.repeats = Infinity;
      this.countNext = true;
      return;
    }
    if (n === 99 && v === 30) {
      if (this.loopAt < 0 || this.repeats <= 0) return;
      if (this.repeats === Infinity) this.jumped = true;
      else this.repeats--;
      this.p = this.loopAt;
      return;
    }
    if (n === 6 && this.countNext) {
      this.countNext = false;
      this.repeats = v === 127 || v === 0 ? Infinity : v - 1;
      this.loopAt = this.p;
      return;
    }
    if (n === 99) this.msb = v;
    else if (n === 98) this.lsb = v;
    else if (n === 6 && this.msb === 16 && this.lsb === 15) this.info.mode = v;
    else if (n === 6 && this.msb === 16 && this.lsb === 16) this.info.depth = v;
    out.emit(CC, n, v);
  }
}

/** Parses the type 1 MIDI file at o; each event plays on the MIDI channel in its status byte. */
export function parseMpkMidi(d: Uint8Array, o: number, end = d.length): Sequence | null {
  if (o + 14 > end || be32(d, o) !== 0x4d546864 || be32(d, o + 4) !== 6) return null;
  const n = (d[o + 10] << 8) | d[o + 11];
  const ppq = (d[o + 12] << 8) | d[o + 13];
  if (!n || n > 32 || !ppq || ppq & 0x8000) return null;
  const spans: [number, number][] = [];
  let p = o + 14;
  for (let k = 0; k < n; k++) {
    if (p + 8 > end || be32(d, p) !== 0x4d54726b) return null;
    const len = be32(d, p + 4);
    if (p + 8 + len > end) return null;
    spans.push([p + 8, p + 8 + len]);
    p += 8 + len;
  }
  const info: SongInfo = {mode: -1, depth: 0};
  const seq = flatten(
    () => spans.map(([a, b]) => new MidiTrack(d, a, b, info)),
    ppq,
    500000,
    p - o,
  );
  if (!seq.events.some((e) => e.kind === NOTE_ON)) return null;
  return {
    ...seq,
    gain: 0.3,
    reverb: info.mode < 0 ? undefined : {type: info.mode, depth: info.depth << 8},
  };
}
