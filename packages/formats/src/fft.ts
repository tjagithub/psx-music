// Final Fantasy Tactics sound driver: "smds" sequences and "wds"/"dwds" sample sets.
// Ported from VGMTrans (zlib license, (c) The VGMTrans Team), src/main/formats/FFT.
import {ascii, u16, u32} from "@psx/disc/bytes";
import {FftTrack} from "./fft-track";
import type {Sequence} from "./seq";
import {flatten} from "./tracks";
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

/** "dwds" entries store the envelope fields as bytes. */
function dwdsRegs(d: Uint8Array, e: number): [number, number] {
  return adsrRegs(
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
}

/** "wds " entries pack them into a rate word and a mode word. */
function wdsRegs(d: Uint8Array, e: number): [number, number] {
  const rate = u32(d, e + 8);
  const mode = u16(d, e + 12);
  const sm = (mode >> 4) & 7;
  return adsrRegs(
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
    const regs = sig === "dwds" ? dwdsRegs(d, e) : wdsRegs(d, e);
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
