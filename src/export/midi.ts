import {
  BEND,
  CC,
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
import {SeqCursor} from "@psx/formats/cursor";
import type {Bank} from "../player/types";

export interface MidiOptions {
  title?: string;
  /** Passes through an endless loop before the fade, as in the player (default 1). */
  loops?: number;
  /** Fade after the last pass, written as channel volume steps (default 0: stop at the loop end). */
  fadeSec?: number;
  /** Sets each channel's pitch-bend range from its program's first tone. */
  bank?: Bank | null;
}

type Ev = {tick: number; n: number; bytes: number[]};
const MAX_SEC = 3600;
/**
 * Controllers the driver formats use for NRPN/RPN data; dropped so they cannot clash with the
 * bend-range RPN.
 */
const PARAM_CCS = new Set([6, 38, 98, 99, 100, 101]);

function vlq(n: number): number[] {
  const out = [n & 0x7f];
  while ((n >>>= 7)) out.unshift((n & 0x7f) | 0x80);
  return out;
}
const meta = (type: number, data: number[]): number[] => [0xff, type, ...vlq(data.length), ...data];
const text = (s: string): number[] => [...new TextEncoder().encode(s)];
const tempoMeta = (us: number): number[] =>
  meta(0x51, [(us >> 16) & 0xff, (us >> 8) & 0xff, us & 0xff]);

/** Linear driver volumes (amplitude ∝ value) to General MIDI's square law (amplitude ∝ value²). */
const toGm = (v: number, linear: boolean): number =>
  linear ? Math.round(127 * Math.sqrt(Math.max(0, Math.min(127, v)) / 127)) : v;

/** A channel message's bytes after the first: over 127 would read as the next message. */
const dataByte = (v: number, i: number): number => (i ? Math.max(0, Math.min(127, v)) : v);

/** One pass over a song: what each event writes and the channel state it leaves behind. */
class Conversion {
  readonly tracks = new Map<number, Ev[]>();
  tick = 0;
  sec = 0;
  tempo: number;
  private fadeAt = -1;
  private nextStep = 0;
  private marks = 0;
  private n = 0;
  private readonly loops: number;
  private readonly fadeSec: number;
  private readonly linear: boolean;
  private readonly bank: Bank | null | undefined;
  private readonly vol = new Map<number, number>();
  private readonly bendRange = new Map<number, number>();
  private readonly sounding = new Map<number, Set<number>>();

  constructor(seq: Sequence, o: MidiOptions) {
    this.loops = Math.max(1, o.loops ?? 1);
    this.fadeSec = Math.max(0, o.fadeSec ?? 0);
    this.linear = !!seq.linear;
    this.bank = o.bank;
    this.tempo = seq.tempo;
    this.put(-1, 0, tempoMeta(seq.tempo));
    if (o.title) this.put(-1, 0, meta(0x03, text(o.title)));
  }

  private put(key: number, tick: number, bytes: number[]): void {
    let t = this.tracks.get(key);
    if (!t) this.tracks.set(key, (t = []));
    t.push({tick, n: this.n++, bytes: key < 0 ? bytes : bytes.map(dataByte)});
  }

  get done(): boolean {
    return this.sec > MAX_SEC || (this.fadeAt >= 0 && this.sec >= this.fadeAt + this.fadeSec);
  }

  private fade(): number {
    if (this.fadeAt < 0 || this.fadeSec <= 0) return 1;
    return Math.max(0, 1 - (this.sec - this.fadeAt) / this.fadeSec);
  }

  private volume(ch: number): number[] {
    return [
      0xb0 | (ch & 15),
      7,
      Math.round(toGm(this.vol.get(ch) ?? 127, this.linear) * Math.sqrt(this.fade())),
    ];
  }

  fadeStep(): void {
    if (this.fadeAt < 0 || !(this.sec >= this.nextStep)) return;
    for (const ch of this.tracks.keys()) if (ch >= 0) this.put(ch, this.tick, this.volume(ch));
    this.nextStep = this.sec + 0.1;
  }

  /** Starts the fade once an endless loop has played often enough. */
  passed(cur: SeqCursor, before: number): void {
    if (cur.infinite && cur.passes > before && cur.passes >= this.loops && this.fadeAt < 0)
      this.nextStep = this.fadeAt = this.sec;
  }

  event(e: SeqEvent): void {
    const c = e.ch & 15;
    switch (e.kind) {
      case NOTE_ON:
        this.noteOn(e);
        break;
      case NOTE_OFF:
        this.put(e.ch, this.tick, [0x80 | c, e.a, 0]);
        this.sounding.get(e.ch)?.delete(e.a);
        break;
      case CC:
        this.control(e);
        break;
      case PROGRAM:
        this.program(e);
        break;
      case BEND: {
        const v = Math.max(0, Math.min(16383, e.a + 8192));
        this.put(e.ch, this.tick, [0xe0 | c, v & 0x7f, v >> 7]);
        break;
      }
      case TEMPO:
        this.tempo = e.a;
        this.put(-1, this.tick, tempoMeta(e.a));
        break;
      case LOOP_START:
        this.mark(1, "loopStart");
        break;
      case LOOP_END:
        this.mark(2, "loopEnd");
        break;
    }
  }

  private noteOn(e: SeqEvent): void {
    this.put(e.ch, this.tick, [0x90 | (e.ch & 15), e.a, Math.max(1, toGm(e.b, this.linear))]);
    let s = this.sounding.get(e.ch);
    if (!s) this.sounding.set(e.ch, (s = new Set()));
    s.add(e.a);
  }

  private control(e: SeqEvent): void {
    const c = e.ch & 15;
    if (e.a === 7) {
      this.vol.set(e.ch, e.b);
      this.put(e.ch, this.tick, this.volume(e.ch));
    } else if (e.a === 11) this.put(e.ch, this.tick, [0xb0 | c, 11, toGm(e.b, this.linear)]);
    else if (!PARAM_CCS.has(e.a)) this.put(e.ch, this.tick, [0xb0 | c, e.a, e.b]);
  }

  /** A program change, followed by its bend range (RPN 0) when that differs. */
  private program(e: SeqEvent): void {
    const c = e.ch & 15;
    this.put(e.ch, this.tick, [0xc0 | c, e.a & 0x7f]);
    const range = this.bank?.programs[e.a]?.tones[0]?.pbmax;
    if (range === undefined || range === this.bendRange.get(e.ch)) return;
    this.bendRange.set(e.ch, range);
    for (const [k, v] of [
      [101, 0],
      [100, 0],
      [6, Math.min(127, range)],
      [38, 0],
      [101, 127],
      [100, 127],
    ])
      this.put(e.ch, this.tick, [0xb0 | c, k, v]);
  }

  /** Writes a loop marker the first time it is met. */
  private mark(bit: number, label: string): void {
    if (!(this.marks & bit)) this.put(-1, this.tick, meta(0x06, text(label)));
    this.marks |= bit;
  }

  releaseSounding(): void {
    for (const [ch, notes] of this.sounding)
      for (const k of notes) this.put(ch, this.tick, [0x80 | (ch & 15), k, 0]);
  }
}

/**
 * Standard MIDI File (format 1): a tempo track, then one track per channel. Endless loops play
 * "loops" times like the player; the first pass gets loopStart/loopEnd markers.
 */
export function seqToMidi(seq: Sequence, o: MidiOptions = {}): Uint8Array {
  const out = new Conversion(seq, o);
  const cur = new SeqCursor(seq);
  for (let e = cur.event, guard = 0; e && guard < 4_000_000; e = cur.event, guard++) {
    out.tick += e.delta;
    out.sec += (e.delta * out.tempo) / 1e6 / seq.resolution;
    if (e.kind === END || out.done) break;
    out.fadeStep();
    out.event(e);
    const before = cur.passes;
    cur.next();
    out.passed(cur, before);
  }
  out.releaseSounding();
  return writeSmf(out.tracks, out.tick, seq.resolution);
}

function writeSmf(tracks: Map<number, Ev[]>, end: number, resolution: number): Uint8Array {
  const chunks: number[][] = [];
  for (const key of [...tracks.keys()].sort((a, b) => a - b)) {
    const evs = tracks.get(key)!.sort((a, b) => a.tick - b.tick || a.n - b.n);
    const out: number[] = [];
    if (key >= 0)
      out.push(
        0,
        ...meta(0x03, text("Channel " + (key + 1))),
        ...(key > 15 ? [0, ...meta(0x21, [key >> 4])] : []),
      );
    let at = 0;
    for (const e of evs) {
      out.push(...vlq(e.tick - at), ...e.bytes);
      at = e.tick;
    }
    out.push(...vlq(Math.max(0, end - at)), ...meta(0x2f, []));
    chunks.push(out);
  }
  const mid = new Uint8Array(14 + chunks.reduce((s, c) => s + 8 + c.length, 0));
  const v = new DataView(mid.buffer);
  mid.set([0x4d, 0x54, 0x68, 0x64]);
  v.setUint32(4, 6);
  v.setUint16(8, 1);
  v.setUint16(10, chunks.length);
  v.setUint16(12, Math.min(0x7fff, resolution));
  let p = 14;
  for (const c of chunks) {
    mid.set([0x4d, 0x54, 0x72, 0x6b], p);
    v.setUint32(p + 4, c.length);
    mid.set(c, p + 8);
    p += 8 + c.length;
  }
  return mid;
}
