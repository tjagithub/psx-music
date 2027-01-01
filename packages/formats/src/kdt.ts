// Konami (KCET) "SDSQ" sound blocks with KDT1 sequences, as in Vandal Hearts 2. Event rules follow
// VGMTrans KonamiPS1Seq (zlib) and the game's driver (SLES_024.69, track reader at 0x800ebe60).
import {u16, u32} from "@psx/disc/bytes";
import {
  BAR,
  BEND,
  CC,
  NOTE_OFF,
  NOTE_ON,
  PROGRAM,
  REVERB_DEPTH,
  type Sequence,
  TEMPO,
  TONE_EDIT,
} from "./seq";
import {settleDepth} from "./reverb-depth";
import {flatten, type Track, type TrackOut} from "./tracks";

/** Vandal Hearts 2 sets libspu reverb mode 5 (hall) at sound init; a song can pick its own. */
const REVERB_MODE = 5;
/** Driver updates per second: root counter 2 at sysclock/8 with target 0x1ca0 (0x800e182c). */
const UPDATE_HZ = 33868800 / 8 / 0x1ca0;
/** The LFOs and slides run on every 11th update (0x800e1728). */
const LFO_UPDATES = 11;
/** Controllers without a handler in the driver (0x8009ae84). */
const IGNORED_CC = new Set([65, 110]);
/** What differs between the builds of the driver. */
export interface KdtBuild {
  updateHz: number;
  /** The tempo step of command 71's parameter. */
  step(x: number): number;
  /** Commands 76 and 77 set the tempo step itself, below 128 and from 128 on. */
  rawSteps: boolean;
  /** The reverb the driver sets up; a song can pick its own. */
  mode: number;
  depth: number;
}
const PS1_BUILD: KdtBuild = {
  updateHz: UPDATE_HZ,
  step: (x) => x * 2 + 2,
  rawSteps: false,
  mode: REVERB_MODE,
  // Set at sound init (0x800e7690); a sequence without its own keeps whatever was set last
  depth: 0x28,
};
/** Silent Hill 2's SOUNDCD.IRX (docs/konami-sh2.md): .text 0x79e, 0x9c0c, 0x170 and 0x190. */
export const PS2_BUILD: KdtBuild = {
  updateHz: 1e6 / 1950,
  step: (x) => Math.min(255, x * 2 + 10),
  rawSteps: true,
  mode: 4,
  depth: 0x28,
};
/** The same driver's effects play on the other core, with a reverb of its own (0x1a4 to 0x1d8). */
export const PS2_EFFECTS: KdtBuild = {...PS2_BUILD, mode: 2, depth: 0x14};
/** The driver's pan (0x800e8058): one side stays full, the other falls to 1/64 or 0. */
const PAN_SIDES: [number[], number[]] = [
  Array.from({length: 128}, (_, p) => (p <= 64 ? 1 : (128 - p) / 64)),
  Array.from({length: 128}, (_, p) => (p < 64 ? p / 64 : 1)),
];
/** Each update adds the tempo step (2x+2; 104 at load) to an 8-bit counter; a carry is one tick. */
const DEFAULT_STEP = 104;

/**
 * The driver rescales deltas to 120 (or 96) ticks per quarter (0x800ec118); other timebases play as
 * is.
 */
function driverPpq(ppq: number): number {
  const known = [48, 96, 192, 240, 288, 360, 384, 480, 768, 960];
  return known.includes(ppq) ? (ppq % 5 ? 96 : 120) : ppq;
}

/** Microseconds per quarter note for a tempo step. */
const stepTempo = (ppq: number, step: number, {updateHz}: KdtBuild): number =>
  Math.round((driverPpq(ppq) * 256 * 1e6) / (updateHz * step));

/** NRPN 99=16/98=16 sets the reverb depth; the ones below 98=14 edit tones. */
interface SongInfo {
  depth: number;
  /** Libspu reverb mode a song asks for (98=15), as Silent Hill's do. */
  mode?: number;
}

/**
 * The song-wide loop: NRPN 99=20 on any track at tick t0, 99=30 at t1, count from the next CC6 (127
 * = forever).
 */
export interface SongLoop {
  t0: number;
  t1: number;
  count: number;
}

/**
 * Concise-ignore: the event layout is the reference for this class. An event is [varlen delta]
 * status [param]; a param with bit 7 set means the next event has no delta. Status < 0x80 is a note
 * (param = velocity, 0 = note-off of that key). 0xca/0xcb release the last key with no param (0xcb:
 * no delta next). Other commands: 70 channel, 71 tempo (step x*2+2), 72 bend, 73 program, 127 end;
 * the rest are MIDI controllers. Controller 91 picks the reverb send: 0 = the tone's flag, 1 = off,
 * 2 = on (driver 0x800e9bb4). Loops are song-wide (driver 0x800ec704): after the loop-start tick
 * every track saves its place, and after the loop-end tick every track goes back to it, even one
 * that has already ended.
 */
export class KdtTrack implements Track {
  tick = 0;
  loopTick = 0;
  jumped = false;
  done = false;
  ch: number;
  private p: number;
  private noDelta = false;
  private last = 0;
  private msb = -1;
  private lsb = -1;
  private saved: {p: number; last: number; ch: number; wait: number} | null = null;
  private passEnd: number;
  private repeats: number;
  private pending = -1;
  /** Ticks where this track's 99=20 / 99=30 / loop count appear, for finding the song loop. */
  readonly marks = {start: -1, end: -1, count: 127};

  constructor(
    private readonly d: Uint8Array,
    start: number,
    private readonly end: number,
    ch: number,
    private readonly info: SongInfo,
    private readonly loop: SongLoop | null = null,
    private readonly ppq = 480,
    private readonly build = PS1_BUILD,
  ) {
    this.p = start;
    this.ch = ch;
    this.passEnd = loop ? loop.t1 + 1 : 0;
    this.repeats = loop ? (loop.count === 127 ? Infinity : loop.count) : 0;
  }

  /**
   * At the loop end, goes back to the place saved at the loop start (the rest of its wait
   * included). The loop spans ticks t0+1..t1: the driver saves after the start tick and jumps after
   * the end tick.
   */
  private rewind(): boolean {
    const l = this.loop;
    if (!l || !this.saved || this.repeats <= 0) return false;
    if (this.repeats === Infinity) this.jumped = true;
    else this.repeats--;
    this.loopTick = this.passEnd - (l.t1 - l.t0);
    this.tick = this.passEnd;
    this.passEnd += l.t1 - l.t0;
    ({p: this.p, last: this.last, ch: this.ch} = this.saved);
    this.pending = this.saved.wait;
    this.noDelta = false;
    return true;
  }

  step(out: TrackOut): void {
    if (!this.noDelta) return this.wait();
    if (this.p >= this.end) return this.finish();
    const s = this.d[this.p++];
    if (s < 0x80) this.note(out, s);
    else this.command(out, s & 0x7f);
  }

  /** Takes the delta before the next event and applies the song loop. */
  private wait(): void {
    const d = this.d;
    if (this.pending >= 0) {
      this.tick += this.pending;
      this.pending = -1;
    } else {
      if (this.p >= this.end) return this.finish();
      let b: number;
      let v = 0;
      do {
        b = d[this.p++];
        v = ((v << 7) | (b & 0x7f)) >>> 0;
      } while (b & 0x80 && this.p < this.end);
      this.tick += v;
    }
    this.noDelta = true;
    const l = this.loop;
    if (l && !this.saved && this.tick > l.t0)
      this.saved = {p: this.p, last: this.last, ch: this.ch, wait: this.tick - l.t0 - 1};
    if (l && this.tick >= this.passEnd) this.rewind();
  }

  private note(out: TrackOut, key: number): void {
    const v = this.d[this.p++];
    this.noDelta = (v & 0x80) !== 0;
    this.last = key;
    if (v & 0x7f) out.emit(NOTE_ON, key, v & 0x7f);
    else out.emit(NOTE_OFF, key);
  }

  private command(out: TrackOut, cmd: number): void {
    if (cmd === 74 || cmd === 75) {
      this.noDelta = cmd === 75;
      out.emit(NOTE_OFF, this.last);
      return;
    }
    const v = this.d[this.p++];
    this.noDelta = (v & 0x80) !== 0;
    const x = v & 0x7f;
    if (cmd === 70) this.ch = x & 15;
    else if (cmd === 71) this.tempo(out, this.build.step(x));
    else if (this.build.rawSteps && (cmd === 76 || cmd === 77))
      this.tempo(out, cmd === 77 ? x | 0x80 : x);
    else if (cmd === 72) out.emit(BEND, (x << 7) - 8192);
    else if (cmd === 73) out.emit(PROGRAM, x);
    else if (cmd === 127) this.finish();
    else this.control(out, cmd, x);
  }

  /** A step of 0 stops the driver's clock, which no song does. */
  private tempo(out: TrackOut, step: number): void {
    if (step) out.emit(TEMPO, stepTempo(this.ppq, step, this.build));
  }

  /** End of data: a track that saved a loop place waits for the loop end and goes back. */
  private finish(): void {
    if (this.loop && this.saved && this.tick < this.passEnd && this.rewind()) return;
    this.done = true;
  }

  private control(out: TrackOut, n: number, v: number): void {
    if (n === 99 && (v === 20 || v === 30)) this.loopMark(v);
    else if (n === 99) this.msb = v;
    else if (n === 98) this.lsb = v;
    else if (n === 6) this.dataEntry(out, v);
    else if (n === 118) this.bar(out, v);
    else if (IGNORED_CC.has(n)) return;
    else if (n !== 91) out.emit(CC, n, v);
    else if (v) out.emit(CC, 91, v === 1 ? 0 : 127);
  }

  /** CC118: sixteenths per bar, and a bar starts; from 0x40 on it marks a place for the game. */
  private bar(out: TrackOut, v: number): void {
    if (v && v < 0x40) out.emit(BAR, (v * this.ppq) / 4);
  }

  private loopMark(v: number): void {
    if (v === 20 && this.marks.start < 0) this.marks.start = this.tick;
    if (v === 30 && this.marks.start >= 0 && this.marks.end < 0) this.marks.end = this.tick;
    this.msb = v;
  }

  private dataEntry(out: TrackOut, v: number): void {
    if (this.msb === 20) this.marks.count = v;
    else if (this.msb === 16 && this.lsb === 16) {
      this.info.depth = v;
      out.emit(REVERB_DEPTH, v << 8);
    } else if (this.msb < 0 || this.msb > 16 || this.lsb < 1) return;
    else if (this.lsb < 14) out.emit(TONE_EDIT, this.msb * 32 + this.lsb, v);
    else if (this.lsb === 23) out.emit(TONE_EDIT, 23, v);
    // libspu has modes 0-9 and the driver ignores 0; Vandal Hearts 2 sends 80, which does nothing
    else if (this.lsb === 15 && v && v < 10) this.info.mode = v;
    else if (this.lsb > 16) out.skip("nrpn");
  }
}

function loopMarks(d: Uint8Array, a: number, b: number) {
  const t = new KdtTrack(d, a, b, 0, {depth: 0});
  for (let n = 0; n < 200000 && !t.done && (t.marks.start < 0 || t.marks.end < 0); n++)
    t.step({emit() {}, skip() {}});
  return t.marks;
}

/** Finds the song loop by running each track once without looping. */
export function songLoop(d: Uint8Array, spans: [number, number][]): SongLoop | null {
  let best: SongLoop | null = null;
  for (const [a, b] of spans) {
    const m = loopMarks(d, a, b);
    if (m.start >= 0 && (!best || m.start < best.t0))
      best = {t0: m.start, t1: m.end, count: m.count};
    else if (best && m.start === best.t0 && m.end >= 0 && (best.t1 < 0 || m.end < best.t1))
      best.t1 = m.end;
  }
  return best && best.t1 > best.t0 ? best : null;
}

/** Parses the KDT1 at o (header: "KDT1", size, timebase, track count, u16 track sizes). */
export function parseKdt(
  d: Uint8Array,
  o: number,
  end = d.length,
  build = PS1_BUILD,
): Sequence | null {
  if (o + 16 > end || u32(d, o) !== 0x3154444b) return null;
  const ppq = u32(d, o + 8);
  const n = u32(d, o + 12);
  if (!n || n > 32 || !ppq || ppq > 0x3c0) return null;
  const spans: [number, number][] = [];
  let p = o + 16 + 2 * n;
  for (let t = 0; t < n; t++) {
    const q = p + u16(d, o + 16 + 2 * t);
    if (q > end) return null;
    spans.push([p, q]);
    p = q;
  }
  const info: SongInfo = {depth: build.depth};
  const loop = songLoop(d, spans);
  const seq = flatten(
    () => spans.map(([a, b], t) => new KdtTrack(d, a, b, t & 15, info, loop, ppq, build)),
    ppq,
    stepTempo(ppq, DEFAULT_STEP, build),
    p - o,
  );
  if (!seq.events.some((e) => e.kind === NOTE_ON)) return null;
  const driver = {kcet: true, driverHz: build.updateHz / LFO_UPDATES, panSides: PAN_SIDES};
  return {
    ...seq,
    ...driver,
    gain: 0.3,
    reverb: {type: info.mode ?? build.mode, depth: settleDepth(seq.events) ?? info.depth << 8},
  };
}

/**
 * Every KDT1 song of the SDSQ block at o ("SDSQ", 16, size, id; "KCET", "TSDB" count, then "KDT2"
 * entries).
 */
export function parseSdsq(d: Uint8Array, o: number): {id: number; index: number; seq: Sequence}[] {
  const tag = (q: number, s: string) =>
    u32(d, q)
    === (s.charCodeAt(0)
      | (s.charCodeAt(1) << 8)
      | (s.charCodeAt(2) << 16)
      | (s.charCodeAt(3) << 24))
      >>> 0;
  if (o + 0x24 > d.length || !tag(o, "SDSQ") || !tag(o + 0x10, "KCET") || !tag(o + 0x18, "TSDB"))
    return [];
  const out = [];
  const count = Math.min(u32(d, o + 0x20), 64);
  for (let i = 0, p = o + 0x24; i < count && p + 32 <= d.length && tag(p, "KDT2"); i++) {
    const next = p + 16 + u32(d, p + 4);
    const seq = parseKdt(d, p + 16);
    if (seq) out.push({id: u32(d, o + 12), index: u32(d, p + 8), seq});
    p = next;
  }
  return out;
}
