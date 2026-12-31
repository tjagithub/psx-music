// Square AKAO sound driver, PlayStation versions 1 (FF7) and 2 (Parasite Eve): one track's event interpreter.
// Ported from VGMTrans (zlib license, (c) The VGMTrans Team), src/main/formats/Akao.
import {
  ADSR_OPS,
  DELTA,
  DRUM_BASE,
  LEVEL,
  type Shared,
  SKIP,
  SPLIT_BASE,
  SUB_SKIP,
  V1_SKIP,
  V1_SUB,
} from "./akao-ops";
import {AkaoRepeats} from "./akao-repeat";
import {detuneBend, FX, fx, Glide, Legato} from "./akao-fx";
import {u16} from "@psx/disc/bytes";
import {ADSR, BEND, CC, NOTE_OFF, NOTE_ON, PROGRAM, REVERB_DEPTH, SLUR, TEMPO} from "./seq";
import type {Track, TrackOut} from "./tracks";

const s8 = (v: number): number => (v << 24) >> 24;

export class AkaoTrack implements Track {
  tick = 0;
  loopTick = -1;
  jumped = false;
  done = false;
  private octave = 4;
  private transpose = 0;
  private readonly lg = new Legato();
  private readonly gl = new Glide();
  private drum = false;
  private prog = 0;
  private readonly reps = new AkaoRepeats();
  private lastDelta = 0;
  private oneTime = -1;
  private fixed = 0;
  private tuning = 0;
  private readonly level: Record<number, number> = {7: 127, 10: 64, 11: 127};
  private tempo = 0;
  private note = -1;
  private offAt = 0;
  private cutAt = 0;
  private readonly seen = new Map<number, number>();

  constructor(
    private readonly d: Uint8Array,
    private p: number,
    private readonly end: number,
    private readonly sh: Shared,
  ) {}

  release(out: TrackOut): void {
    this.flush(out);
  }

  private flush(out: TrackOut): void {
    const off = this.lg.whole ? this.offAt : this.cutAt;
    if (this.note >= 0) out.emit(NOTE_OFF, this.note, 0, Math.min(0, off - this.tick));
    this.note = -1;
  }

  private stop(out: TrackOut): void {
    this.flush(out);
    this.done = true;
  }

  private slide(out: TrackOut, ctrl: number, to: number, len: number): void {
    const from = this.level[ctrl];
    const steps = Math.min(len, 32);
    for (let k = 1; k <= steps; k++)
      out.emit(
        CC,
        ctrl,
        Math.round(from + ((to - from) * k) / steps),
        Math.round((len * k) / steps),
      );
    this.level[ctrl] = to;
  }

  /** Reads a relative pointer: the target counts from the byte after it. */
  private rel(): number {
    const v = (u16(this.d, this.p) << 16) >> 16;
    this.p += 2;
    return this.p + v;
  }

  private instrument(map: Map<number, number>, base: number, at: number): number {
    if (!map.has(at)) map.set(at, map.size);
    return base + (map.get(at) as number);
  }

  private tempoUs(raw: number): number {
    return Math.round(this.sh.tempoUnit / Math.max(1, raw));
  }

  private noteOp(op: number, out: TrackOut): void {
    const dt = this.fixed || Math.max(this.oneTime, 0) || DELTA[op % 11];
    this.oneTime = -1;
    this.lastDelta = dt;
    if (op < 0x84) {
      if (this.note >= 0 && this.lg.slur) out.emit(SLUR, 0);
      this.flush(out);
      const k = Math.floor(op / 11);
      this.note = this.drum ? 24 + k : this.octave * 12 + k + this.transpose;
      out.emit(NOTE_ON, this.note, 127);
    }
    if (op < 0x8f) {
      // A note or tie: the driver stops it 2 ticks short unless the next note joins it.
      if (this.note >= 0)
        [this.offAt, this.cutAt] = [this.tick + dt, this.tick + Math.max(dt - 2, 0)];
      this.lg.note();
      this.gl.fire(out, this.note >= 0);
    } else {
      this.lg.end();
      this.flush(out);
    }
    this.tick += dt;
  }

  step(out: TrackOut): void {
    const d = this.d;
    // A damaged jump can also lead to before the data.
    if (this.p < 0 || this.p >= this.end) {
      this.stop(out);
      return;
    }
    if (!this.seen.has(this.p)) this.seen.set(this.p, this.tick);
    const op = d[this.p++];
    if (this.sh.v1 && op >= 0xe0) this.v1op(op, out);
    else if (op <= 0x99) this.noteOp(op, out);
    else if (op === 0xfc) this.sub(out);
    else if (op in ADSR_OPS) out.emit(ADSR, ADSR_OPS[op], d[this.p++]);
    else if (op in LEVEL) {
      this.level[LEVEL[op]] = d[this.p++];
      out.emit(CC, LEVEL[op], this.level[LEVEL[op]]);
    } else if (FX.has(op)) this.p = fx(op, d, this.p, out, this.lg, this.gl, this.sh.v1);
    else if (op in SKIP) {
      out.skip(op.toString(16));
      this.p += SKIP[op];
    } else this.op(op, out);
  }

  private op(op: number, out: TrackOut): void {
    const d = this.d;
    switch (op) {
      case 0xa0:
        this.stop(out);
        return;
      case 0xa1:
        this.prog = d[this.p++];
        this.sh.arts.add(this.prog);
        out.emit(PROGRAM, this.prog);
        return;
      case 0xa2:
        this.lastDelta = this.oneTime = d[this.p++];
        return;
      case 0xa9:
      case 0xab:
        this.slide(out, op === 0xa9 ? 11 : 10, d[this.p + 1], d[this.p] || 256);
        this.p += 2;
        return;
      case 0xa5:
        this.octave = d[this.p++];
        return;
      case 0xa6:
      case 0xa7:
        this.octave += op === 0xa6 ? 1 : -1;
        return;
      case 0xc8:
      case 0xc9:
      case 0xca:
        this.repeat(op, out);
        return;
      default:
        this.tone(op, out);
    }
  }

  /** The ops that shape the sound; anything else ends the track. */
  private tone(op: number, out: TrackOut): void {
    const d = this.d;
    switch (op) {
      case 0xb0:
        out.emit(ADSR, 2, d[this.p++]);
        out.emit(ADSR, 3, d[this.p++]);
        return;
      case 0xb3:
        out.emit(ADSR, 0, 0);
        return;
      case 0xc0:
      case 0xc1:
        this.transpose = (op === 0xc1 ? this.transpose : 0) + s8(d[this.p++]);
        return;
      case 0xc2:
      case 0xc3:
        out.emit(CC, 91, op === 0xc2 ? 127 : 0);
        return;
      case 0xd8:
      case 0xd9:
        this.tuning = Math.max(
          -128,
          Math.min(127, (op === 0xd9 ? this.tuning : 0) + s8(d[this.p++])),
        );
        out.emit(BEND, detuneBend(this.tuning));
        return;
      case 0xdc:
        this.fixed = Math.min(Math.max(this.lastDelta + s8(d[this.p++]), 1), 255);
        return;
      default:
        out.skip(op.toString(16));
        this.sh.unknown.add(op.toString(16));
        this.stop(out);
        return;
    }
  }

  /** 0xC8 opens a repeat, 0xC9 counts it, 0xCA repeats again. */
  private repeat(op: number, out: TrackOut): void {
    if (op === 0xc8) this.reps.open(this.p);
    else if (op === 0xc9) {
      const n = this.d[this.p++] || 256;
      this.p = this.reps.close(n, this.p);
    } else {
      const {to, forever} = this.reps.again();
      // A repeat that never ends is the song loop.
      if (forever) this.loop(to, out);
      else this.p = to;
    }
  }

  /** A jump back to an event already played: the song's loop point. */
  private loop(dest: number, out: TrackOut): void {
    this.flush(out);
    if (this.seen.has(dest)) {
      if (this.loopTick < 0) this.loopTick = this.seen.get(dest) as number;
      this.jumped = true;
    }
    this.p = dest;
  }

  /** Version 1 (FF7) has the 0xFC sub-events as plain events from 0xE8, and overlay voices. */
  private v1op(op: number, out: TrackOut): void {
    if (op in V1_SUB) this.sub(out, V1_SUB[op]);
    else if (op === 0xf4) {
      this.prog = this.d[this.p];
      this.p += 2;
      this.sh.arts.add(this.prog);
      out.emit(PROGRAM, this.prog);
    } else if (op === 0xf8 || op === 0xf9) {
      // Alternate voice: notes take turns on two voices, the old one fading at this release rate.
      out.emit(ADSR, 5, op === 0xf8 ? this.d[this.p++] & 0x1f : -1);
    } else if (op in V1_SKIP) {
      out.skip(op.toString(16));
      this.p += V1_SKIP[op];
    } else {
      out.skip(op.toString(16));
      this.sh.unknown.add(op.toString(16));
      this.stop(out);
    }
  }

  /** Sets the tempo (0x00), or slides to it over len ticks (0x01). */
  private tempoOp(op: number, out: TrackOut): void {
    const d = this.d;
    const len = op === 0x01 ? d[this.p++] || 256 : 0;
    const to = u16(d, this.p);
    this.p += 2;
    const steps = Math.min(len, 32);
    for (let k = 1; k <= steps; k++)
      out.emit(
        TEMPO,
        this.tempoUs(this.tempo + ((to - this.tempo) * k) / steps),
        0,
        Math.round((len * k) / steps),
      );
    if (!len) out.emit(TEMPO, this.tempoUs(to));
    this.tempo = to;
  }

  /** Conditional jumps: 0x07 on a zero byte, 0x08/0x09 on the repeat's n-th pass. */
  private branch(op: number): void {
    const v = this.d[this.p++];
    const dest = this.rel();
    const taken = op === 0x07 ? v === 0 : this.reps.breaks(v || 256, op === 0x09);
    if (taken) this.p = dest;
  }

  /** Passes over a sub-op that isn't played, except the reverb depth. */
  private skip(op: number, out: TrackOut): void {
    // 0x02 (reverb depth) is taken; 0x15 and 0x16 (time signature, bar number) make no sound.
    if (op !== 0x02 && op !== 0x15 && op !== 0x16)
      out.skip("fc" + op.toString(16).padStart(2, "0"));
    else if (op === 0x02) {
      const depth = Math.min(0x7fff, u16(this.d, this.p));
      if (this.sh.depth < 0) this.sh.depth = depth;
      out.emit(REVERB_DEPTH, depth);
    }
    this.p += SUB_SKIP[op];
  }

  private sub(out: TrackOut, given?: number): void {
    const d = this.d;
    const op = given ?? d[this.p++];
    if (op in SUB_SKIP) return this.skip(op, out);
    switch (op) {
      case 0x00:
      case 0x01:
        this.tempoOp(op, out);
        return;
      case 0x04:
        this.drum = true;
        out.emit(PROGRAM, this.instrument(this.sh.drums, DRUM_BASE, this.rel()));
        return;
      case 0x05:
        this.drum = false;
        out.emit(PROGRAM, this.prog);
        return;
      case 0x06:
        this.loop(this.rel(), out);
        return;
      case 0x07:
      case 0x08:
      case 0x09:
        this.branch(op);
        return;
      case 0x0a:
        this.prog = d[this.p++];
        this.sh.arts.add(this.prog);
        out.emit(PROGRAM, this.prog);
        return;
      case 0x12:
        this.slide(out, 7, d[this.p + 1], d[this.p] || 256);
        this.p += 2;
        return;
      case 0x14:
        this.prog = this.instrument(this.sh.splits, SPLIT_BASE, this.rel());
        out.emit(PROGRAM, this.prog);
        return;
      default:
        out.skip("fc" + op.toString(16).padStart(2, "0"));
        this.sh.unknown.add("fc" + op.toString(16));
        this.stop(out);
        return;
    }
  }
}
