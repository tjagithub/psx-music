// CD-ROM XA ADPCM (Mode 2 Form 2 audio sectors), as the PS1 CD controller decodes it.

export const XA_DATA = 24;
const PORTIONS = 18;
const K0 = [0, 60, 115, 98];
const K1 = [0, 0, -52, -55];

export interface XaFormat {
  stereo: boolean;
  rate: number;
  bits8: boolean;
}

/** Reads the subheader coding byte: bit 0 stereo, bit 2 half rate (18.9 kHz), bit 4 8-bit samples. */
export const xaFormat = (coding: number): XaFormat => ({
  stereo: (coding & 3) === 1,
  rate: coding & 4 ? 18900 : 37800,
  bits8: (coding & 0x30) === 0x10,
});

/** Stereo frames (or mono samples) one audio sector holds. */
export const xaSamples = (f: XaFormat): number => (f.bits8 ? 2016 : 4032) / (f.stereo ? 2 : 1);

/** A unit's sample as 16 bits: the whole byte, or the nibble that unit `b` owns. */
const widen = (byte: number, b: number, bits8: boolean): number =>
  bits8 ? ((byte << 24) >> 24) << 8 : (((b & 1 ? byte >> 4 : byte) << 28) >> 28) << 12;

/** Decodes sectors of one stream in order, keeping each channel's filter history between them. */
export class XaDecoder {
  private hist = new Int32Array(4);

  constructor(readonly fmt: XaFormat) {}

  /**
   * Decodes the raw sector at d[o] into interleaved stereo (mono is doubled) at out[at]; returns
   * frames written.
   */
  sector(d: Uint8Array, o: number, out: Int16Array, at: number): number {
    const {stereo, bits8} = this.fmt;
    const blocks = bits8 ? 4 : 8;
    let frame = at;
    for (let p = 0; p < PORTIONS; p++) {
      const base = o + XA_DATA + p * 128;
      for (let b = 0; b < blocks; b++) {
        const start = stereo ? frame + (b >> 1) * 28 : frame + b * 28;
        this.block(d, base, b, out, start);
      }
      frame += stereo ? (blocks / 2) * 28 : blocks * 28;
    }
    return frame - at;
  }

  /** Decodes sound unit `b` of the portion at d[base] into out, from frame `start`. */
  private block(d: Uint8Array, base: number, b: number, out: Int16Array, start: number): void {
    const {stereo, bits8} = this.fmt;
    const param = d[base + 4 + b];
    const shift = (param & 15) > 12 ? 9 : param & 15;
    const filter = (param >> 4) & 3;
    const ch = stereo ? b & 1 : 0;
    let old = this.hist[ch * 2];
    let older = this.hist[ch * 2 + 1];
    for (let j = 0; j < 28; j++) {
      const byte = d[base + 16 + j * 4 + (bits8 ? b : b >> 1)];
      const raw = widen(byte, b, bits8);
      let v = (raw >> shift) + ((old * K0[filter] + older * K1[filter] + 32) >> 6);
      v = Math.max(-32768, Math.min(32767, v));
      older = old;
      old = v;
      const k = (start + j) * 2;
      if (stereo) out[k + ch] = v;
      else out[k] = out[k + 1] = v;
    }
    this.hist[ch * 2] = old;
    this.hist[ch * 2 + 1] = older;
  }
}
