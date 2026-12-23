import {
  GLIDE,
  LFO,
  LFO_DELAY,
  LFO_DEPTH,
  LFO_OFF,
  LFO_ON,
  LFO_PAN,
  LFO_RATE,
  LFO_SLIDE,
} from "./seq";
import type {TrackOut} from "./tracks";

// Square AKAO effect events, from our analysis of the FF7 and Parasite Eve sound drivers:
// vibrato, tremolo and auto-pan LFOs, pitch slides, and legato (slurred notes).

/**
 * The driver's legato state. CC slurs the notes after the next one; CD, D1, CB, DB or a rest end it
 * at the note before.
 */
export class Legato {
  private on = false;
  private full = false;
  /** The next note slurs from the last one: no new key on. */
  slur = false;
  /** The last note plays its whole length instead of stopping 2 ticks short. */
  whole = false;

  /** CC (legato) or version 1's D0 (full-length notes); each clears the other. */
  start(full: boolean): void {
    this.on = !full;
    this.full = full;
    this.slur = false;
  }

  /** After a note or tie: how it joins the next note. */
  note(): void {
    this.slur = this.on;
    this.whole = this.on || this.full;
  }

  end(): void {
    this.on = this.full = this.slur = this.whole = false;
  }
}

/** A4's pitch slide waits for the next note or tie; a rest keeps it waiting. */
export class Glide {
  private next: [number, number] | null = null;

  arm(key: number, len: number): void {
    this.next = [key, len];
  }

  /** At a note (after its NOTE_ON) or a tie: a sounding note slides from the pitch it has. */
  fire(out: TrackOut, sounding: boolean): void {
    if (this.next && sounding) out.emit(GLIDE, this.next[0], this.next[1]);
    this.next = null;
  }
}

/**
 * D8/D9 detune as a 14-bit bend over 12 semitones: the driver scales pitch by 1 + t/128 up, 1 +
 * t/256 down.
 */
export function detuneBend(t: number): number {
  const semis = 12 * Math.log2(1 + t / (t >= 0 ? 128 : 256));
  return Math.max(-8192, Math.min(8191, Math.round((semis / 12) * 8192)));
}

/** Opcodes fx() handles. */
export const FX = new Set([
  0xa4, 0xb4, 0xb5, 0xb6, 0xb8, 0xb9, 0xba, 0xbc, 0xbd, 0xbe, 0xcb, 0xcc, 0xcd, 0xd0, 0xd1, 0xda,
  0xdb, 0xdd, 0xde, 0xdf,
]);

/** Runs one effect event and returns the read position after its arguments. */
export function fx(
  op: number,
  d: Uint8Array,
  p: number,
  out: TrackOut,
  lg: Legato,
  gl: Glide,
  v1: boolean,
): number {
  const ev = (t: number, field: number, b: number): void => out.emit(LFO, t * 8 + field, b);
  switch (op) {
    case 0xa4:
      gl.arm((d[p + 1] << 24) >> 24, d[p] || 256);
      return p + 2;
    case 0xcc:
      lg.start(false);
      return p;
    case 0xd0:
      if (v1) lg.start(true);
      return p;
    case 0xda:
      // Portamento turns legato on; the glide itself isn't played (no FF7 or PE1 song uses it).
      out.skip("da");
      lg.start(false);
      return p + 1;
    case 0xcb:
      for (let t = 0; t < 3; t++) ev(t, LFO_OFF, 0);
      lg.end();
      return p;
    case 0xcd:
    case 0xd1:
    case 0xdb:
      lg.end();
      return p;
  }
  return lfo(op, d, p, out);
}

/** The LFO ops: DD-DF depth slides, and the on, depth and off events. */
function lfo(op: number, d: Uint8Array, p: number, out: TrackOut): number {
  const ev = (t: number, field: number, b: number): void => out.emit(LFO, t * 8 + field, b);
  // Auto-pan depths are stored one bit lower than vibrato and tremolo depths.
  const shift = (t: number): number => (t === LFO_PAN ? 7 : 8);
  if (op >= 0xdd && op <= 0xdf) {
    const t = op - 0xdd;
    ev(t, LFO_SLIDE, (d[p] || 256) * 0x10000 + (d[p + 1] << shift(t)));
    return p + 2;
  }
  // B4-B6 vibrato, B8-BA tremolo, BC-BE auto-pan: on, depth, off.
  const t = (op - 0xb4) >> 2;
  const kind = (op - 0xb4) & 3;
  if (kind === 2) {
    ev(t, LFO_OFF, 0);
    return p;
  }
  if (kind === 1) {
    ev(t, LFO_DEPTH, d[p] << shift(t));
    return p + 1;
  }
  if (t !== LFO_PAN) ev(t, LFO_DELAY, d[p++]);
  ev(t, LFO_RATE, d[p++] || 256);
  ev(t, LFO_ON, d[p++]);
  return p;
}
