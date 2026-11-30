// Final Fantasy Tactics sound driver: "smds" sequences and "wds"/"dwds" sample sets.
// Ported from VGMTrans (zlib license, (c) The VGMTrans Team), src/main/formats/FFT.
import {ascii, u16, u32} from "@psx/disc/bytes";
import {ADSR, CC, NOTE_OFF, NOTE_ON, PROGRAM, type Sequence, TEMPO} from "./seq";
import {flatten, type Track, type TrackOut} from "./tracks";
import {adsrRegs, makeTone, type Program, sampleSpans} from "./vab";

export interface DriverBank {
  format: string;
  tag: number;
  programs: (Program | null)[];
  vagOffsets: number[];
  vagSizes: number[];
  headerSize: number;
  bodySize: number;
  /** Vibrato waveforms (64 bytes, 0x80 centre) that tones pick by index. */
  lfo?: Uint8Array[];
}

/** Parses a wds/dwds sample set: one single-sample instrument per entry. */
export function parseWds(d: Uint8Array, o: number): DriverBank | null {
  const sig = ascii(d, o, 4);
  if ((sig !== "dwds" && sig !== "wds ") || o + 0x30 > d.length) return null;
  const hdr = u32(d, o + 0x10);
  const body = u32(d, o + 0x14);
  const n = u32(d, o + 0x1c) + 1;
  if (body === 0 || body > 0x80000 || n > 512 || 0x30 + n * 16 > hdr || o + hdr + 16 > d.length)
    return null;
  for (let k = 0; k < 16; k++) if (d[o + hdr + k]) return null;
  const starts: number[] = [];
  const programs: (Program | null)[] = Array.from({length: Math.max(256, n)}, () => null);
  for (let i = 0; i < n; i++) {
    const e = o + 0x30 + i * 16;
    starts.push(sig === "wds " ? u32(d, e) * 8 : u32(d, e));
    let regs: [number, number];
    if (sig === "dwds") {
      regs = adsrRegs(
        d[e + 13] > 1 ? 1 : 0,
        d[e + 8],
        d[e + 9],
        d[e + 12],
        1,
        1,
        d[e + 10],
        1,
        d[e + 11],
      );
    } else {
      const rate = u32(d, e + 8);
      const mode = u16(d, e + 12);
      const sm = (mode >> 4) & 7;
      regs = adsrRegs(
        (mode & 7) >> 2,
        rate,
        rate >> 8,
        rate >> 12,
        sm >> 2,
        (sm >> 1) & 1,
        rate >> 16,
        ((mode >> 8) & 7) >> 2,
        rate >> 24,
      );
    }
    const semi = (d[e + 7] << 24) >> 24;
    const tone = makeTone({
      vag: i + 1,
      center: 60 - semi,
      shift: d[e + 6] >> 1,
      adsr1: regs[0],
      adsr2: regs[1],
      prog: i,
      mode: 4,
    });
    programs[i] = {index: i, mvol: 127, prior: 0, mode: 0, mpan: 64, tones: [tone]};
  }
  const sizes = sampleSpans(starts, body);
  return {
    format: sig === "dwds" ? "FFT dwds" : "Square wds",
    tag: u32(d, o + 0x20),
    programs,
    vagOffsets: [0, ...starts],
    vagSizes: [0, ...sizes],
    headerSize: hdr,
    bodySize: body,
  };
}

const DELTA = [0, 192, 144, 96, 72, 64, 48, 36, 32, 24, 18, 16, 12, 9, 8, 6, 4, 3, 2];
// 0x9c and 0xc3 aren't in VGMTrans; their argument counts make every looping track of MUSIC_09/11/17/19/97 the same length.
const ARGS: Record<number, number> = {
  0x97: 2,
  0x9c: 3,
  0xc3: 1,
  0xa2: 2,
  0xa9: 1,
  0xad: 1,
  0xb8: 3,
  0xc6: 1,
  0xc7: 2,
  0xc8: 1,
  0xd0: 1,
  0xd1: 1,
  0xd2: 1,
  0xd4: 2,
  0xd6: 1,
  0xd7: 1,
  0xd8: 3,
  0xd9: 3,
  0xe3: 1,
  0xe4: 3,
  0xe5: 3,
  0xe9: 1,
  0xeb: 1,
  0xec: 3,
  0xed: 3,
  0xf8: 3,
  0xf9: 2,
  0xfb: 1,
  0xfc: 2,
  0xfd: 1,
  0xfe: 1,
};
// Sequence ADSR opcodes → sequencer ADSR fields (see ADSR_* in player/sequencer.ts).
const ADSR_OPS: Record<number, number> = {0xc2: 1, 0xc9: 2, 0xca: 3, 0xc4: 4, 0xc5: 5};

class FftTrack implements Track {
  tick = 0;
  loopTick = -1;
  jumped = false;
  done = false;
  private octave = 3;
  private on = -1;
  private loopPt = -1;
  private loopOct = 3;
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

  private off(out: TrackOut): void {
    if (this.on >= 0) out.emit(NOTE_OFF, this.on);
    this.on = -1;
  }

  private slide(out: TrackOut, ctrl: number, from: number, to: number, dur: number): void {
    const steps = Math.min(dur, 32);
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
    if (this.p >= this.end) {
      this.off(out);
      this.done = true;
      return;
    }
    const op = d[this.p++];
    if (op < 0x80) {
      const data = d[this.p++];
      let dt = DELTA[data % 19];
      if (!dt) dt = d[this.p++];
      this.off(out);
      this.on = this.octave * 12 + Math.floor(data / 19);
      out.emit(NOTE_ON, this.on, op);
      this.tick += dt;
      return;
    }
    const L = this.layer;
    switch (op) {
      case 0x80:
        this.off(out);
        this.tick += d[this.p++];
        break;
      case 0x81:
        this.tick += d[this.p++];
        break;
      case 0x90:
        if (this.loopPt < 0) {
          this.off(out);
          this.done = true;
        } else {
          this.p = this.loopPt;
          this.octave = this.loopOct;
          this.jumped = true;
        }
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
        if (L >= 5) {
          this.p++;
          break;
        }
        this.layer = L + 1;
        this.repeats[L + 1] = d[this.p++] - 1;
        this.begin[L + 1] = this.p;
        this.count[L + 1] = 0;
        this.octAt[L + 1] = this.octave;
        break;
      case 0x99:
        if (L < 1) break;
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
        break;
      case 0x9a:
        if (L >= 1 && this.endAt[L] && this.count[L] === this.repeats[L]) {
          this.p = this.endAt[L];
          this.octave = this.endOct[L];
          this.id[L] = 0;
          this.layer--;
        }
        break;
      case 0xa0:
        out.emit(TEMPO, Math.round(60e6 / Math.max(1, (d[this.p++] * 256) / 218)));
        break;
      case 0xac:
        out.emit(PROGRAM, d[this.p++]);
        break;
      case 0xba:
      case 0xbb:
        out.emit(CC, 91, op === 0xba ? 127 : 0);
        break;
      case 0xc0:
        out.emit(ADSR, 0, 0);
        break;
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
      default:
        if (ADSR_OPS[op]) out.emit(ADSR, ADSR_OPS[op], d[this.p++]);
        else this.p += ARGS[op] ?? 0;
    }
  }
}

export interface Smds {
  seq: Sequence;
  title: string;
  wdsId: number;
}

export function parseSmds(d: Uint8Array, o: number): Smds | null {
  if (ascii(d, o, 4) !== "smds" || o + 0x24 > d.length) return null;
  const size = u16(d, o + 8);
  const nt = d[o + 0x14];
  const tp = u16(d, o + 0x1e);
  const pp = u16(d, o + 0x20);
  if (nt < 1 || nt > 32 || size < 0x22 + nt * 2 || o + size > d.length || tp > pp || pp > size)
    return null;
  const ptrs: number[] = [];
  for (let i = 0; i < nt; i++) ptrs.push(u16(d, o + 0x22 + i * 2));
  if (ptrs.some((p) => p < 0x22 || p >= size)) return null;
  const title = ascii(d, o + tp, pp - tp).trim();
  const seq = flatten(() => ptrs.map((p) => new FftTrack(d, o + p, o + size)), 48, 500000, size);
  return {seq, title, wdsId: u16(d, o + 0x16)};
}
