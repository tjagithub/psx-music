// Williams Entertainment Sound System (WESS): "SPSX" module files (.WMD) and their sample files
// (.LCD), as in PSX Doom, Mortal Kombat 3 and Robotron X. Layout worked out from those demo discs.
import {s16, u16, u32} from "@psx/disc/bytes";
import {BEND, CC, LOOP_START, NOTE_OFF, NOTE_ON, PROGRAM, type Sequence} from "./seq";
import {flatten, type Track, type TrackOut} from "./tracks";
import {makeTone, type Program, type Tone} from "./vab";

export const WMD_MAGIC = 0x58535053; // "SPSX" as a little-endian u32

/** Argument bytes after each opcode; every track of the three games parses to its exact size. */
const ARGS = [
  0, 0, 0, 0, 0, 0, 0, 2, 1, 2, 0, 1, 1, 1, 1, 1, 1, 2, 1, 3, 4, 4, 1, 1, 2, 2, 2, 2, 0, 0, 2, 2, 2,
  0, 0, 0,
];
const [PATCH, PITCH, VOL, PAN, PEDAL, REVERB, CHORUS, ON, OFF, JUMP, END] = [
  7, 9, 12, 13, 14, 15, 16, 17, 18, 32, 34,
];

export interface WessSeq {
  index: number;
  seq: Sequence;
  /** Every track jumps back somewhere: music. One-shot sequences are sound effects. */
  loops: boolean;
  /** Sample ids the sequence's patches use. */
  samples: Set<number>;
}

export interface WessModule {
  /** By patch number; tone.vag is the sample id + 1 (slot 0 empty, as in a VAB). */
  programs: (Program | null)[];
  sampleSizes: number[];
  seqs: WessSeq[];
  byteLength: number;
}

interface TrackInfo {
  patch: number;
  vol: number;
  pan: number;
  reverb: number;
  ppq: number;
  bpm: number;
  labels: number[];
  start: number;
  end: number;
}

// Events: a varlen delta, an opcode, its arguments. Labels point at an opcode, so after a jump the
// next event has no delta.
class WessTrack implements Track {
  tick = 0;
  loopTick = 0;
  jumped = false;
  done = false;
  private p: number;
  private noDelta = false;
  private seen = new Map<number, number>();

  constructor(
    private readonly d: Uint8Array,
    private readonly t: TrackInfo,
  ) {
    this.p = t.start;
  }

  step(out: TrackOut): void {
    const d = this.d;
    if (this.tick === 0 && this.p === this.t.start) this.setUp(out);
    if (!this.noDelta) this.wait();
    this.noDelta = false;
    if (this.p >= this.t.end) return void (this.done = true);
    if (!this.seen.has(this.p)) this.seen.set(this.p, this.tick);
    const op = d[this.p];
    const a = this.p + 1;
    if (op >= ARGS.length) return void (this.done = true);
    this.p = a + ARGS[op];
    this.play(out, op, a);
  }

  /** The track header's patch and mix, sent before its first event. */
  private setUp(out: TrackOut): void {
    out.emit(PROGRAM, this.t.patch);
    out.emit(CC, 7, this.t.vol);
    out.emit(CC, 10, this.t.pan);
    out.emit(CC, 91, this.t.reverb ? 127 : 0);
  }

  private wait(): void {
    let v = 0;
    let b: number;
    do {
      b = this.d[this.p++];
      v = ((v << 7) | (b & 0x7f)) >>> 0;
    } while (b & 0x80 && this.p < this.t.end);
    this.tick += v;
  }

  /** Runs op, whose arguments start at a. */
  private play(out: TrackOut, op: number, a: number): void {
    const d = this.d;
    switch (op) {
      case ON:
        out.emit(d[a + 1] ? NOTE_ON : NOTE_OFF, d[a], d[a + 1]);
        break;
      case OFF:
        out.emit(NOTE_OFF, d[a]);
        break;
      case PATCH:
        out.emit(PROGRAM, u16(d, a));
        break;
      case PITCH:
        out.emit(BEND, Math.max(-8192, Math.min(8191, s16(d, a))));
        break;
      case VOL:
        out.emit(CC, 7, d[a]);
        break;
      case PAN:
        out.emit(CC, 10, d[a]);
        break;
      case PEDAL:
        out.emit(CC, 64, d[a]);
        break;
      // The driver switches a voice's reverb on for any nonzero level (PsyDoom psxcmd.cpp).
      case REVERB:
        out.emit(CC, 91, d[a] ? 127 : 0);
        break;
      case CHORUS:
        out.emit(CC, 93, d[a]);
        break;
      case JUMP:
        this.jump(u16(d, a));
        break;
      case END:
        this.done = true;
        break;
      // 0x23 does nothing: it only marks a loop target.
      case 0x23:
        break;
      default:
        out.skip(op.toString(16));
    }
  }

  private jump(label: number): void {
    const to = this.t.labels[label];
    if (to === undefined) return void (this.done = true);
    const p = this.t.start + to;
    const back = this.seen.get(p);
    if (back !== undefined) {
      this.loopTick = back;
      this.jumped = true;
    }
    this.p = p;
    this.noDelta = true;
  }
}

function parseSeq(
  d: Uint8Array,
  o: number,
  end: number,
): {tracks: TrackInfo[]; next: number} | null {
  if (o + 4 > end) return null;
  const n = u16(d, o);
  if (!n || n > 24) return null;
  const tracks: TrackInfo[] = [];
  let p = o + 4;
  for (let i = 0; i < n; i++) {
    if (p + 24 > end) return null;
    const labels = u16(d, p + 18);
    const size = u32(d, p + 20);
    const start = p + 24 + labels * 4;
    if (start + size > end) return null;
    tracks.push({
      patch: u16(d, p + 6),
      vol: d[p + 10],
      pan: d[p + 11],
      reverb: d[p + 5],
      ppq: u16(d, p + 14),
      bpm: u16(d, p + 16),
      labels: Array.from({length: labels}, (_, k) => u32(d, p + 24 + k * 4)),
      start,
      end: start + size,
    });
    p = start + size;
  }
  return {tracks, next: p};
}

/** The 16-byte tone at m, of patch prog. */
function wmdTone(d: Uint8Array, m: number, prog: number): Tone {
  // priority, reverb (unused: tracks set it), volume, pan, root key, fine tune, key range, bend
  // range, sample, ADSR
  return makeTone({
    prior: d[m],
    mode: 0,
    vol: d[m + 2],
    pan: d[m + 3],
    center: d[m + 4],
    shift: d[m + 5],
    min: d[m + 6],
    max: d[m + 7],
    pbmin: d[m + 8],
    pbmax: d[m + 9],
    vag: u16(d, m + 10) + 1,
    adsr1: u16(d, m + 12),
    adsr2: u16(d, m + 14),
    prog,
  });
}

/** N patches at pOff, each a run of the nt tones at mOff. */
function readPatches(d: Uint8Array, pOff: number, n: number, mOff: number, nt: number) {
  const programs: (Program | null)[] = [];
  for (let i = 0; i < n; i++) {
    const count = d[pOff + i * 4];
    const first = u16(d, pOff + i * 4 + 2);
    const tones = [];
    for (let k = first; k < first + count && k < nt; k++) tones.push(wmdTone(d, mOff + k * 16, i));
    programs.push(
      tones.length > 0 ? {index: i, mvol: 127, prior: 0, mode: 0, mpan: 64, tones} : null,
    );
  }
  return programs;
}

/** Sample ids of every patch the tracks start with or switch to. */
function usedSamples(d: Uint8Array, tracks: TrackInfo[], programs: (Program | null)[]) {
  const used = new Set(tracks.map((t) => t.patch));
  for (const t of tracks)
    for (let q = t.start; q < t.end;) {
      while (d[q] & 0x80) q++;
      const op = d[++q];
      if (op === PATCH) used.add(u16(d, q + 1));
      q += 1 + (ARGS[op] ?? 0);
    }
  const samples = new Set<number>();
  for (const u of used) for (const t of programs[u]?.tones ?? []) samples.add(t.vag - 1);
  return samples;
}

/** Parses the module at o: one patch group (SPU driver), its tables, then the sequences. */
export function parseWmd(d: Uint8Array, o = 0): WessModule | null {
  if (o + 44 > d.length || u32(d, o) !== WMD_MAGIC || u32(d, o + 4) !== 1) return null;
  const g = o + 16;
  const n = (k: number) => u16(d, g + k);
  if (d[o + 10] !== 1 || n(10) !== 4 || n(14) !== 16 || n(18) !== 12) return null;
  const pOff = g + 28;
  const mOff = pOff + n(8) * 4;
  const iOff = mOff + n(12) * 16;
  let p = iOff + n(16) * 12 + n(20) * n(22) + u32(d, g + 24);
  if (p > d.length) return null;
  const sampleSizes = Array.from({length: n(16)}, (_, i) => u32(d, iOff + i * 12 + 4));
  const programs = readPatches(d, pOff, n(8), mOff, n(12));
  const seqs: WessSeq[] = [];
  for (let s = 0; s < u16(d, o + 8); s++) {
    const r = parseSeq(d, p, d.length);
    if (!r) return null;
    const samples = usedSamples(d, r.tracks, programs);
    const t0 = r.tracks[0];
    const seq = flatten(
      () => r.tracks.map((t) => new WessTrack(d, t)),
      t0.ppq || 120,
      Math.round(60e6 / (t0.bpm || 120)),
      r.next - p,
    );
    const loops = seq.events.some((e) => e.kind === LOOP_START);
    seqs.push({index: s, seq, loops, samples});
    p = r.next;
  }
  return {programs, sampleSizes, seqs, byteLength: p - o};
}

/** An .LCD file: u16 count and u16 sample ids in a 2 KiB header, then those samples in order. */
export function parseLcd(d: Uint8Array, sizes: number[]): {id: number; offset: number}[] | null {
  const count = u16(d, 0);
  if (!count || 2 + count * 2 > 2048) return null;
  const out = [];
  let at = 2048;
  for (let i = 0; i < count; i++) {
    const id = u16(d, 2 + i * 2);
    if (id >= sizes.length) return null;
    out.push({id, offset: at});
    at += sizes[id];
  }
  return at === d.length ? out : null;
}
