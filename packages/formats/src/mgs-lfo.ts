// Konami (MGS) per-track vibrato (E1, E2) and random pitch (E3) settings. The player's LFOs run
// them: a note re-arms both, as the driver restarts them on every key on.
import {LFO, LFO_DELAY, LFO_DEPTH, LFO_OFF, LFO_ON, LFO_RDM, LFO_SLIDE, LFO_VIB} from "./seq";
import type {TrackOut} from "./tracks";

/**
 * Wave codes the player reads from an LFO_ON: vibrato 0x100 + cadence, random 1 << 24 + mask,
 * speed.
 */
const VIBRATO = 0x100;
const RANDOM = 1 << 24;
const field = (slot: number, f: number): number => (slot << 3) | f;

export class Modulation {
  private vib = {hold: 0, cad: 0, depth: 0};
  /** E2: steps over which the depth rises to its setting. */
  private rise = 0;
  private rdm = {speed: 0, mask: 0};
  private armed = false;

  command(op: number, a: number, b: number, c: number): void {
    if (op === 0xe1) this.vib = {hold: a, cad: b, depth: c};
    else if (op === 0xe2) this.rise = a;
    else this.rdm = {speed: a, mask: (b << 8) + c};
  }

  /** The events that set both LFOs up for a note about to start. */
  arm(out: TrackOut): void {
    const {hold, cad, depth} = this.vib;
    const on = depth > 0 && cad > 0;
    const random = this.rdm.speed > 0 && this.rdm.mask > 0;
    if (!on && !random && !this.armed) return;
    this.armed = on || random;
    if (on) this.vibrato(out, hold, cad, depth << 8);
    else out.emit(LFO, field(LFO_VIB, LFO_OFF), 0);
    if (random)
      out.emit(LFO, field(LFO_RDM, LFO_ON), RANDOM + (this.rdm.mask << 8) + this.rdm.speed);
    else out.emit(LFO, field(LFO_RDM, LFO_OFF), 0);
  }

  /**
   * The depth rises by depth / steps per step once the hold is over; the player's slide starts at
   * once.
   */
  private vibrato(out: TrackOut, hold: number, cad: number, depth: number): void {
    out.emit(LFO, field(LFO_VIB, LFO_ON), VIBRATO + cad);
    out.emit(LFO, field(LFO_VIB, LFO_DELAY), hold);
    const rise = this.rise;
    if (!rise) return void out.emit(LFO, field(LFO_VIB, LFO_DEPTH), depth);
    out.emit(LFO, field(LFO_VIB, LFO_DEPTH), hold ? 0 : Math.floor(depth / rise));
    out.emit(LFO, field(LFO_VIB, LFO_SLIDE), ((hold + rise) << 16) + depth);
  }
}
