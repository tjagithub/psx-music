// Parasite Eve 2: one track of the MIDI file that follows an hMPK bank, with driver extensions.
import {BEND, CC, NOTE_OFF, NOTE_ON, PROGRAM, REVERB_DEPTH, TEMPO} from "./seq";
import type {Track, TrackOut} from "./tracks";

/** The driver keeps 9 return addresses per track. */
const MAX_CALLS = 9;
/** Song settings tracks report: NRPN 16/15 = libspu reverb mode, 16/16 = depth (<< 8). */
export interface MpkSongInfo {
  mode: number;
  depth: number;
}

/** How many data bytes follow a channel status; this driver's note-off has one. */
function dataBytes(s: number): number {
  if (s >= 0xf0) return 0;
  return [0x80, 0xc0, 0xd0].includes(s & 0xf0) ? 1 : 2;
}

// One MTrk. Note-off has no velocity byte; f5 hh ll calls the s16 offset from the event's end,
// f6 returns (driver 0x800537dc).
export class MidiTrack implements Track {
  tick = 0;
  loopTick = 0;
  jumped = false;
  done = false;
  // The last channel message's MIDI channel: tracks share channels, some carry only controllers.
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
    private readonly info: MpkSongInfo,
  ) {
    this.p = start;
  }

  private vl(): number {
    let v = 0;
    let b: number;
    do {
      b = this.d[this.p++];
      v = ((v << 7) | (b & 0x7f)) >>> 0;
    } while (b & 0x80 && this.p < this.end);
    return v;
  }

  step(out: TrackOut): void {
    const d = this.d;
    if (this.p < 0 || this.p >= this.end) {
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
    if (this.p + dataBytes(s) > this.end) this.done = true;
    else this.channel(out, s, d[this.p], d[this.p + 1]);
  }

  /** A channel message with data bytes a and b; other statuses go to system(). */
  private channel(out: TrackOut, s: number, a: number, b: number): void {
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
        out.skip("a0");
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
        out.skip("d0");
        this.p += 1;
        return;
      case 0xe0:
        out.emit(BEND, ((b << 7) | a) - 8192);
        this.p += 2;
        return;
      default:
        this.system(out, s);
    }
  }

  private system(out: TrackOut, s: number): void {
    const d = this.d;
    if (s === 0xf5) this.call();
    else if (s === 0xf6) {
      const back = this.stack.pop();
      if (back === undefined) this.done = true;
      else this.p = back;
    } else if (s === 0xf0) {
      out.skip("f0");
      while (this.p < this.end && d[this.p] !== 0xf7) this.p++;
      this.p++;
    } else if (s === 0xff) this.meta(out);
    else this.done = true;
  }

  private call(): void {
    const off = ((this.d[this.p] << 24) >> 16) | this.d[this.p + 1];
    this.p += 2;
    if (this.stack.length >= MAX_CALLS) this.done = true;
    this.stack.push(this.p);
    this.p += off;
  }

  private meta(out: TrackOut): void {
    const d = this.d;
    const type = d[this.p++];
    const n = this.vl();
    if (type === 0x51 && n === 3)
      out.emit(TEMPO, (d[this.p] << 16) | (d[this.p + 1] << 8) | d[this.p + 2]);
    this.p += n;
    if (type === 0x2f) this.done = true;
  }

  // NRPN 99=20 (then data = count, 127 = forever) and 99=30 bracket a loop; other controllers
  // pass through.
  private control(out: TrackOut, n: number, v: number): void {
    if (this.loopControl(n, v)) return;
    if (n === 99) this.msb = v;
    else if (n === 98) this.lsb = v;
    else if (n === 6 && this.msb === 16 && this.lsb === 15) this.info.mode = v;
    else if (n === 6 && this.msb === 16 && this.lsb === 16) {
      this.info.depth = v;
      out.emit(REVERB_DEPTH, v << 8);
    }
    out.emit(CC, n, v);
  }

  /** Handles the controllers that steer the loop; false for any other. */
  private loopControl(n: number, v: number): boolean {
    if (n === 99 && v === 20) {
      this.loopAt = this.p;
      this.loopTick = this.tick;
      this.repeats = Infinity;
      this.countNext = true;
    } else if (n === 99 && v === 30) this.loopBack();
    else if (n === 6 && this.countNext) {
      this.countNext = false;
      this.repeats = v === 127 || v === 0 ? Infinity : v - 1;
      this.loopAt = this.p;
    } else return false;
    return true;
  }

  private loopBack(): void {
    if (this.loopAt < 0 || this.repeats <= 0) return;
    if (this.repeats === Infinity) this.jumped = true;
    else this.repeats--;
    this.p = this.loopAt;
  }
}
