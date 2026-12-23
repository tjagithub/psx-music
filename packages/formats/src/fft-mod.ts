// Final Fantasy Tactics' detune, vibrato and tremolo opcodes (docs/square-fft.md).
import * as S from "./seq";
import type {TrackOut} from "./tracks";

/** LFO_ON values from here are FFT waves: + LFO number · 65536 + period · 256 + depth byte. */
export const FFT_WAVE = 1 << 26;

/** The opcodes FftMod plays, with their argument counts. */
export const MOD_ARGS: Record<number, number> = {
  0xd0: 1,
  0xd1: 1,
  0xd2: 1,
  0xd7: 1,
  0xd8: 3,
  0xda: 0,
  0xdb: 0,
  0xe3: 1,
  0xe4: 3,
  0xe6: 0,
  0xe7: 0,
};

/** One track's detune and LFO state. */
export class FftMod {
  private detune = 0;
  /** The pitch and volume LFOs' last wave, and whether they run. */
  private readonly wave = [-1, -1];
  private readonly on = [false, false];

  play(op: number, args: Uint8Array, out: TrackOut): void {
    if (op <= 0xd2) {
      this.tune(op, (args[0] << 24) >> 24, out);
      return;
    }
    // 0xd7-0xdb and 0xe3-0xe7 are the same five opcodes
    const n = op < 0xe0 ? S.LFO_VIB : S.LFO_TREM;
    const kind = op - (op < 0xe0 ? 0xd7 : 0xe3);
    if (kind === 0) this.ramp(n, args[0], out);
    else if (kind === 1) this.set(n, args, out);
    else this.turn(n, kind === 3, out);
  }

  /** Detune in 1/256 semitones: set or moved by 1/8 semitones, or moved by 1/32. */
  private tune(op: number, v: number, out: TrackOut): void {
    this.detune = op === 0xd0 ? v << 5 : this.detune + (v << (op === 0xd1 ? 5 : 3));
    // a full bend is 2 semitones
    out.emit(S.BEND, this.detune * 16);
  }

  /** Sets an LFO's wave and delay and turns it on; it does nothing without a period or a depth. */
  private set(n: number, [period, depth, delay]: Uint8Array, out: TrackOut): void {
    if (!period || !depth) return;
    this.wave[n] = FFT_WAVE + n * 65536 + period * 256 + depth;
    out.emit(S.LFO, n * 8 + S.LFO_RAMP, 256);
    out.emit(S.LFO, n * 8 + S.LFO_DELAY, delay);
    this.on[n] = false;
    this.turn(n, true, out);
  }

  /** Fades an LFO in over n + 1 steps. */
  private ramp(n: number, steps: number, out: TrackOut): void {
    if (steps < 255) out.emit(S.LFO, n * 8 + S.LFO_RAMP, Math.trunc(256 / (steps + 1)));
  }

  private turn(n: number, on: boolean, out: TrackOut): void {
    if (this.wave[n] < 0 || on === this.on[n]) return;
    this.on[n] = on;
    out.emit(S.LFO, n * 8 + (on ? S.LFO_ON : S.LFO_OFF), on ? this.wave[n] : 0);
  }
}
