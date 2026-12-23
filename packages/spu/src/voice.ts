import type {Program, Tone} from "@psx/formats/vab";
import {decodeBlock, FLAG_END, FLAG_REPEAT, FLAG_START} from "./adpcm";
import {Envelope, OFF, RELEASE} from "./envelope";
import {GAUSS} from "./gauss";

/** One of the 24 hardware voices: ADPCM decoder, pitch counter, Gaussian interpolation and ADSR. */
export class Voice {
  ram: Uint8Array = new Uint8Array(0);
  addr = 0;
  repeat = 0;
  private flags = 0;
  private pos = 0;
  private counter = 0;
  pitch = 0x1000;
  private readonly buf = new Int16Array(28);
  private readonly hist = new Int32Array(2);
  private h0 = 0;
  private h1 = 0;
  private h2 = 0;
  private h3 = 0;
  readonly env = new Envelope();
  /** The envelope registers of the last key on. */
  adsr1 = 0;
  adsr2 = 0;
  volL = 0;
  volR = 0;
  reverb = false;
  on = false;
  // Sequencer bookkeeping.
  ch = -1;
  note = -1;
  vel = 0;
  keyed = false;
  sustained = false;
  /** Note-off under a slur: still keyed, waiting for the next note's pitch. */
  slurred = false;
  startedAt = 0;
  bankGain = 1;
  tone: Tone | null = null;
  prog: Program | null = null;
  vag = 0;
  /** The channel's volume and pan when a `latched` song last set them on this note. */
  latch = {vol: 127, expr: 127, pan: 64};
  /** Driver vibrato: wave (null = off), phase 0..239, step per 60 Hz tick, depth, current offset. */
  lfoWave: Uint8Array | null = null;
  lfoPhase = 0;
  lfoRate = 0;
  lfoDepth = 0;
  lfoSemis = 0;
  /**
   * AKAO pitch slide the sequencer runs: semitones aimed for, 16.16 offset, step per song tick,
   * ticks left.
   */
  glide = 0;
  glideAcc = 0;
  glideStep = 0;
  glideLeft = 0;

  constructor(readonly index: number) {}

  keyOn(ram: Uint8Array, start: number, adsr1: number, adsr2: number): void {
    this.ram = ram;
    this.addr = start;
    this.repeat = start;
    this.hist[0] = this.hist[1] = 0;
    this.decode();
    this.pos = 0;
    this.counter = 0;
    this.h3 = this.h2 = this.h1 = 0;
    this.h0 = this.buf[0];
    this.adsr1 = adsr1;
    this.adsr2 = adsr2;
    this.env.setAdsr(adsr1, adsr2);
    this.env.keyOn();
    this.on = true;
    this.lfoWave = null;
    this.lfoSemis = 0;
  }

  keyOff(): void {
    this.env.keyOff();
    this.keyed = false;
    this.sustained = false;
  }

  kill(): void {
    this.on = false;
    this.env.phase = OFF;
    this.env.level = 0;
    this.keyed = false;
    this.sustained = false;
    this.ch = -1;
  }

  private decode(): void {
    this.flags = decodeBlock(this.ram, this.addr, this.buf, this.hist);
    if (this.flags & FLAG_START) this.repeat = this.addr;
  }

  private advance(): void {
    if (++this.pos >= 28) {
      this.pos = 0;
      if (this.flags & FLAG_END) {
        this.addr = this.repeat;
        if (!(this.flags & FLAG_REPEAT)) {
          this.env.level = 0;
          this.env.phase = RELEASE;
          this.keyed = false;
        }
      } else this.addr += 16;
      this.decode();
    }
    this.h3 = this.h2;
    this.h2 = this.h1;
    this.h1 = this.h0;
    this.h0 = this.buf[this.pos];
  }

  /** Produces one 44.1 kHz output sample (after envelope, before volume). */
  tick(): number {
    const i = (this.counter >> 4) & 0xff;
    const G = GAUSS;
    let out =
      ((G[0xff - i] * this.h3) >> 15)
      + ((G[0x1ff - i] * this.h2) >> 15)
      + ((G[0x100 + i] * this.h1) >> 15)
      + ((G[i] * this.h0) >> 15);
    out = (out * this.env.level) >> 15;
    this.env.tick();
    if (this.env.phase === OFF) this.on = false;
    this.counter += this.pitch > 0x3fff ? 0x4000 : this.pitch;
    while (this.counter >= 0x1000) {
      this.counter -= 0x1000;
      this.advance();
    }
    return out;
  }
}
