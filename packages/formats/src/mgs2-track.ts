// A track of a Metal Gear Solid 2 song: MGS1's events and the commands its driver adds, from
// iop_main.irx (docs/konami-mgs2.md). Handler addresses are in that module's text.
import {type Echo, SmTrack} from "./mgs-track";
import {
  ADSR,
  ATTACK_MODE,
  GLIDE,
  PROGRAM,
  RELEASE_MODE,
  type SongRegion,
  SUSTAIN_MODE,
} from "./seq";
import type {TrackOut} from "./tracks";

/** The driver's player runs on every second wake of a 2500 us timer (0xf840). */
export const MGS2_HZ = 200;
/** Drum notes play instruments from here: the tail of the Tanker's common bank (0x3c7c, 0x17f4). */
export const MGS2_DRUMS = 0x200;
/** First program number of the instruments a song starts part-way into their sample. */
const CUT = 0x300;
/** No voice sends to the reverb until F6 (0x7f70); that songs start dry is inferred. */
const ECHO: Echo = {start: 0, toggle: true};
/** Libspu mode numbers of F1's sustain values 0 to 2, and of any other. */
const SUSTAIN = [3, 7, 1, 5];
/** Commands with no effect in a song: DB belongs to DA, FE is for the game's volume ducking. */
const IDLE = new Set([0xdb, 0xe4, 0xf0, 0xf4, 0xf5, 0xfe]);
/** Close enough to a slide's end, in semitones. */
const NEAR = 1 / 64;

export type Cuts = Record<number, SongRegion[]>;

/** The program that plays `prog` from `skip` bytes into its sample, added if new. */
function cutProgram(cuts: Cuts, prog: number, skip: number): number {
  const known = Object.entries(cuts).find(([, [r]]) => r.prog === prog && r.skip === skip);
  if (known) return +known[0];
  const id = CUT + Object.keys(cuts).length;
  cuts[id] = [{prog, skip, min: 0, max: 127}];
  return id;
}

export class Sm2Track extends SmTrack {
  private base = 0;
  private curves = false;
  /** E6: share of the way to a new note's pitch that each update goes, of 256; 0 is off. */
  private porta = 0;
  private pitch = -1;
  private target = -1;
  private planned = 0;

  constructor(
    d: Uint8Array,
    p: number,
    tempo: number,
    private readonly cuts: Cuts,
  ) {
    super(d, p, tempo, ECHO, MGS2_DRUMS);
  }

  override step(out: TrackOut): void {
    super.step(out);
    if (this.porta && !this.done) this.approach(out);
  }

  /** Slides on towards the note (0x4a6c), as straight lines of half the time to halve the way. */
  private approach(out: TrackOut): void {
    const rest = this.target - this.pitch;
    if (!rest) return;
    const keep = (1 - this.porta / 256) ** ((256 * this.scale) / this.tempo);
    if (this.planned-- <= 0) {
      const steps = Math.max(1, Math.round(Math.log(0.5) / Math.log(keep) / 2));
      this.planned = steps - 1;
      const near = Math.abs(rest) * keep ** steps < NEAR;
      const by = near ? rest : rest * (1 - keep ** steps);
      if (this.held >= 0) out.emit(GLIDE, by, Math.max(1, Math.round(steps * this.scale)));
      if (near) this.pitch = this.target;
    }
    if (this.pitch !== this.target) this.pitch += rest * (1 - keep);
  }

  protected override slideStart(key: number): number {
    const from = Math.round(this.pitch);
    this.target = key;
    this.planned = 0;
    this.pitch = this.porta && from >= 0 ? from : key;
    return this.porta ? this.pitch : super.slideStart(key);
  }

  /** E4 is not read ahead while E6 is on (0x4f7c). */
  protected override sweepStart(): void {
    if (!this.porta) super.sweepStart();
  }

  protected override program(out: TrackOut, inst: number): void {
    this.base = inst;
    this.curves = false;
    super.program(out, inst);
  }

  protected override command(out: TrackOut, op: number, a: number, b: number, c: number): void {
    if (op === 0xe5) this.porta = 0;
    // an envelope part set by D7 to D9 is linear again
    if (this.curves && op === 0xd7) {
      out.emit(ADSR, ATTACK_MODE, -1);
    } else if (this.curves && op === 0xd8) out.emit(ADSR, SUSTAIN_MODE, -1);
    else if (this.curves && op === 0xd9) out.emit(ADSR, RELEASE_MODE, -1);
    super.command(out, op, a, b, c);
  }

  protected override flow(out: TrackOut, op: number, a: number, b: number, c: number): void {
    if (op === 0xda && a === 255) this.stop(out);
    else if (op === 0xdc) this.cut(out, a * 0x1000 + b * 16);
    else if (op === 0xe6) [this.porta, this.slide] = [a, null];
    else if (op === 0xf1) this.envelope(out, a, b, c);
    else if (!IDLE.has(op)) super.flow(out, op, a, b, c);
  }

  private cut(out: TrackOut, skip: number): void {
    const prog = skip ? cutProgram(this.cuts, this.base, skip) : this.base;
    out.emit(PROGRAM, prog);
    this.inst = prog;
  }

  /** F1 picks each part's curve: attack, sustain (as in the bank's table), release. */
  private envelope(out: TrackOut, attack: number, sustain: number, release: number): void {
    this.curves = true;
    out.emit(ADSR, ATTACK_MODE, attack ? 5 : 1);
    out.emit(ADSR, SUSTAIN_MODE, SUSTAIN[Math.min(sustain, 3)]);
    out.emit(ADSR, RELEASE_MODE, release ? 7 : 3);
  }
}
