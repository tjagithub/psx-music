// Final Fantasy Tactics "smds" tracks, ported from VGMTrans (zlib license, (c) The VGMTrans Team),
// then checked against the driver in SCUS_942.21 (docs/square-fft.md).
import * as S from "./seq";
import {ADSR, CC, NOTE_OFF, NOTE_ON, PROGRAM, TEMPO} from "./seq";
import {FftMod, MOD_ARGS} from "./fft-mod";
import type {Track, TrackOut} from "./tracks";

const DELTA = [0, 192, 144, 96, 72, 64, 48, 36, 32, 24, 18, 16, 12, 9, 8, 6, 4, 3, 2];
// Argument counts from the driver's handlers; the probes in scripts/re/fft need the played ones too.
export const ARGS: Record<number, number> = {
  ...MOD_ARGS,
  0x97: 2,
  0xc3: 1,
  0xc6: 1,
  0xc7: 2,
  0xc8: 1,
  0x9c: 3,
  0xa2: 2,
  0xa9: 1,
  0xad: 1,
  0xb8: 3,
  0xc1: 3,
  0xd3: 2,
  0xd4: 2,
  0xd6: 1,
  0xd9: 3,
  0xe5: 3,
  0xe9: 1,
  0xeb: 1,
  0xec: 3,
  0xed: 3,
  0xf0: 3,
  0xf1: 3,
  0xf2: 2,
  0xf5: 1,
  0xf6: 1,
  0xf7: 1,
  0xf8: 3,
  0xf9: 2,
  0xfb: 1,
  0xfc: 2,
  0xfd: 1,
  0xfe: 1,
};
/** Envelope opcodes → the ADSR event fields their bytes set. */
const ADSR_OPS: Record<number, number[]> = {
  0xc2: [1],
  0xc3: [2],
  0xc4: [4],
  0xc5: [5],
  0xc6: [3],
  0xc7: [2, 3],
  0xc8: [S.ATTACK_MODE],
  0xc9: [S.SUSTAIN_MODE],
  0xca: [S.RELEASE_MODE],
};
/** The release rate a note gets when the next one follows without a rest. */
const JOIN_RELEASE = 6;

export class FftTrack implements Track {
  tick = 0;
  loopTick = -1;
  jumped = false;
  done = false;
  /** The first time signature: beats, beat note. */
  meter: [number, number] | null = null;
  private octave = 5;
  private on = -1;
  /** Length of the sounding note's last step, in ticks. */
  private held = 0;
  private started = false;
  private readonly mod = new FftMod();
  private loopPt = -1;
  private loopOct = 5;
  private vol = 127;
  private pan = 64;
  private layer = 0;
  private readonly begin = [0, 0, 0, 0, 0, 0];
  private readonly count = [0, 0, 0, 0, 0, 0];
  private readonly repeats = [0, 0, 0, 0, 0, 0];
  private readonly endAt = [0, 0, 0, 0, 0, 0];
  private readonly octAt = [0, 0, 0, 0, 0, 0];
  private readonly endOct = [0, 0, 0, 0, 0, 0];
  private readonly id = [0, 0, 0, 0, 0, 0];

  constructor(
    private readonly d: Uint8Array,
    private p: number,
    private readonly end: number,
  ) {}

  /** Keys the note off one tick before its end, as the driver does unless a tie follows. */
  private off(out: TrackOut, joined = false): void {
    const dt = this.held > 1 ? -1 : 0;
    if (this.on >= 0 && joined) out.emit(ADSR, S.RELEASE_CUT, JOIN_RELEASE, dt);
    if (this.on >= 0) out.emit(NOTE_OFF, this.on, 0, dt);
    this.on = -1;
  }

  release(out: TrackOut): void {
    this.off(out);
  }

  private slide(out: TrackOut, ctrl: number, from: number, to: number, dur: number): void {
    const steps = Math.min(dur, Math.max(1, Math.abs(to - from)));
    for (let k = 1; k <= steps; k++)
      out.emit(
        CC,
        ctrl,
        Math.round(from + ((to - from) * k) / steps),
        Math.round((dur * k) / steps),
      );
  }

  step(out: TrackOut): void {
    const d = this.d;
    // reverb is off until 0xba
    if (!this.started) out.emit(CC, 91, 0);
    this.started = true;
    if (this.p >= this.end) {
      this.off(out);
      this.done = true;
      return;
    }
    const op = d[this.p++];
    if (op < 0x80) {
      this.note(op, out);
      return;
    }
    switch (op) {
      case 0x80:
        this.off(out);
        this.tick += d[this.p++];
        break;
      case 0x81:
        this.held = d[this.p++];
        this.tick += this.held;
        break;
      case 0x90:
        this.restart(out);
        break;
      case 0x91:
        this.loopPt = this.p;
        this.loopOct = this.octave;
        if (this.loopTick < 0) this.loopTick = this.tick;
        break;
      case 0x94:
        this.octave = d[this.p++];
        break;
      case 0x95:
        this.octave++;
        break;
      case 0x96:
        this.octave--;
        break;
      case 0x98:
        this.openRepeat();
        break;
      case 0x99:
        this.closeRepeat();
        break;
      case 0x9a:
        this.leaveRepeat();
        break;
      default:
        this.control(op, out);
    }
  }

  private control(op: number, out: TrackOut): void {
    const d = this.d;
    switch (op) {
      case 0xa0:
        out.emit(TEMPO, Math.round(60e6 / Math.max(1, (d[this.p++] * 256) / 218)));
        break;
      case 0xac:
        out.emit(PROGRAM, d[this.p++]);
        out.emit(ADSR, 0, 0);
        break;
      case 0x97:
        this.meter ??= [d[this.p], d[this.p + 1]];
        this.p += 2;
        break;
      case 0xba:
      case 0xbb:
        out.emit(CC, 91, op === 0xba ? 127 : 0);
        break;
      case 0xc0:
        out.emit(ADSR, 0, 0);
        break;
      case 0xe0:
      case 0xe1:
      case 0xe2:
      case 0xe8:
      case 0xea:
        this.mix(op, out);
        break;
      default:
        this.shape(op, out);
    }
  }

  /** LFOs, slides and envelope changes; any other command is skipped. */
  private shape(op: number, out: TrackOut): void {
    const d = this.d;
    if (op in MOD_ARGS) {
      this.mod.play(op, d.subarray(this.p, this.p + MOD_ARGS[op]), out);
      this.p += MOD_ARGS[op];
    } else if (ADSR_OPS[op]) for (const f of ADSR_OPS[op]) out.emit(ADSR, f, d[this.p++]);
    else {
      out.skip(op.toString(16));
      this.p += ARGS[op] ?? 0;
    }
  }

  private note(op: number, out: TrackOut): void {
    const d = this.d;
    const data = d[this.p++];
    let dt = DELTA[data % 19];
    if (!dt) dt = d[this.p++];
    this.off(out, true);
    this.held = dt;
    this.on = this.octave * 12 + Math.floor(data / 19);
    out.emit(NOTE_ON, this.on, op);
    this.tick += dt;
  }

  /** End of the track: back to the loop point when it has one. */
  private restart(out: TrackOut): void {
    if (this.loopPt < 0) {
      this.off(out);
      this.done = true;
    } else {
      this.p = this.loopPt;
      this.octave = this.loopOct;
      this.jumped = true;
    }
  }

  private openRepeat(): void {
    const L = this.layer;
    if (L >= 5) {
      this.p++;
      return;
    }
    this.layer = L + 1;
    this.repeats[L + 1] = this.d[this.p++] - 1;
    this.begin[L + 1] = this.p;
    this.count[L + 1] = 0;
    this.octAt[L + 1] = this.octave;
  }

  private closeRepeat(): void {
    const L = this.layer;
    if (L < 1) return;
    if (this.id[L] !== this.p) {
      this.id[L] = this.endAt[L] = this.p;
      this.endOct[L] = this.octave;
      this.p = this.begin[L];
      this.octave = this.octAt[L];
      this.count[L]++;
    } else if (this.count[L] < this.repeats[L]) {
      this.count[L]++;
      this.p = this.begin[L];
      this.octave = this.octAt[L];
    } else {
      this.id[L] = 0;
      this.layer--;
    }
  }

  /** On the last pass, skips to where the repeat ends. */
  private leaveRepeat(): void {
    const L = this.layer;
    if (L >= 1 && this.endAt[L] && this.count[L] === this.repeats[L]) {
      this.p = this.endAt[L];
      this.octave = this.endOct[L];
      this.id[L] = 0;
      this.layer--;
    }
  }

  /** Volume (0xE0-0xE2) and pan (0xE8, 0xEA), set or slid. */
  private mix(op: number, out: TrackOut): void {
    const d = this.d;
    switch (op) {
      case 0xe0:
        this.vol = d[this.p++];
        out.emit(CC, 7, this.vol);
        break;
      case 0xe1:
        this.vol = Math.max(0, Math.min(127, this.vol + ((d[this.p++] << 24) >> 24)));
        out.emit(CC, 7, this.vol);
        break;
      case 0xe2:
        this.slide(out, 7, this.vol, (this.vol = d[this.p + 1]), d[this.p]);
        this.p += 2;
        break;
      case 0xe8:
        this.pan = d[this.p++];
        out.emit(CC, 10, this.pan);
        break;
      case 0xea:
        this.slide(out, 10, this.pan, (this.pan = d[this.p + 1]), d[this.p]);
        this.p += 2;
        break;
    }
  }
}
