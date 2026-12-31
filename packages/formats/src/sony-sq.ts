// Sony's PS2 sequences (.sq, played by modmidi): one packed MIDI track. Layout: docs/kings-field-4.md.
import {u16, u32} from "@psx/disc/bytes";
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
} from "./seq";
import {SPU2_HZ} from "./sony-hd";

const IECS = 0x53434549;
const SEQU = 0x53657175;
const MIDI = 0x4d696469;
const DEFAULT_TEMPO = 500000;
const META = 0xff;
const META_END = 0x2f;
const META_TEMPO = 0x51;

/** The size of the file at o, or 0 when it is not a sequence. */
export const sqSize = (d: Uint8Array, o = 0): number =>
  o + 0x28 <= d.length && u32(d, o) === IECS && u32(d, o + 0x14) === SEQU ? u32(d, o + 0x1c) : 0;

class Reader {
  readonly events: SeqEvent[] = [];
  readonly skipped: Record<string, number> = {};
  private delta = 0;
  /** The last byte of an event had its top bit set: the next one follows at once. */
  private joined = false;

  constructor(
    private readonly d: Uint8Array,
    private p: number,
  ) {}

  private byte(): number {
    if (this.p >= this.d.length) throw new Error("sequence has no end");
    return this.d[this.p++];
  }

  private length(): number {
    let v = 0;
    for (let i = 0; i < 4; i++) {
      const b = this.byte();
      v = (v << 7) | (b & 0x7f);
      if (b < 0x80) break;
    }
    return v;
  }

  private last(): number {
    const b = this.byte();
    this.joined = b >= 0x80;
    return b & 0x7f;
  }

  private add(kind: number, ch: number, a: number, b = 0): void {
    this.events.push({delta: this.delta, kind, ch, a, b});
    this.delta = 0;
  }

  /** A meta event; true at the end of the track. */
  private meta(): boolean {
    const type = this.byte();
    const size = this.length();
    const at = this.p;
    this.p += size;
    if (type === META_TEMPO)
      this.add(TEMPO, 0, (this.d[at] << 16) | (this.d[at + 1] << 8) | this.d[at + 2]);
    return type === META_END;
  }

  private channel(status: number): void {
    const ch = status & 15;
    const kind = status >> 4;
    if (kind === 8) return this.add(NOTE_OFF, ch, this.last());
    if (kind === 12) return this.add(PROGRAM, ch, this.last());
    // channel pressure has one byte, the kinds below have two
    const a = kind === 13 ? 0 : this.byte() & 0x7f;
    const b = this.last();
    if (kind === 9) return this.add(b ? NOTE_ON : NOTE_OFF, ch, a, b);
    if (kind === 11) return this.add(CC, ch, a, b);
    if (kind === 14) return this.add(BEND, ch, ((b << 7) | a) - 8192);
    const name = (kind << 4).toString(16);
    this.skipped[name] = (this.skipped[name] ?? 0) + 1;
  }

  /** Reads the whole track, which the game starts again when it ends. */
  run(): void {
    let status = 0;
    this.add(LOOP_START, 0, 0, 20);
    for (;;) {
      if (!this.joined) this.delta += this.length();
      this.joined = false;
      if (this.d[this.p] >= 0x80) status = this.byte();
      if (status === META) {
        if (this.meta()) break;
      } else if (status >= 0x80 && status < 0xf0) this.channel(status);
      else throw new Error("unknown event");
    }
    this.add(LOOP_END, 0, 0, 30);
    this.add(END, 0, 0);
  }
}

/** The first song of a file, or null if it is not one. */
export function parseSq(d: Uint8Array): Sequence | null {
  const byteLength = sqSize(d);
  if (!byteLength) return null;
  const midi = u32(d, 0x24);
  if (midi + 0x14 > d.length || u32(d, midi) !== IECS || u32(d, midi + 4) !== MIDI) return null;
  const song = midi + u32(d, midi + 0x10);
  if (song + 6 > d.length) return null;
  const track = new Reader(d, song + u32(d, song));
  const resolution = u16(d, song + 4);
  try {
    track.run();
  } catch {
    return null;
  }
  const {events, skipped} = track;
  if (!resolution || !events.some((e) => e.kind === NOTE_ON)) return null;
  const tempo = events.find((e) => e.kind === TEMPO)?.a ?? DEFAULT_TEMPO;
  return {resolution, tempo, beats: 0, events, byteLength, linear: true, spuHz: SPU2_HZ, skipped};
}
