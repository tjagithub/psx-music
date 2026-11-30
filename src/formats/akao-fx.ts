// Square AKAO effect events, from our analysis of the FF7 and Parasite Eve sound drivers:
// legato (slurred notes).

/** The driver's legato state. CC slurs the notes after the next one; CD, D1, CB, DB or a rest end it at the note before. */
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

/** Opcodes fx() handles. */
export const FX = new Set([0xcb, 0xcc, 0xcd, 0xd0, 0xd1, 0xda, 0xdb]);

/** Runs one legato event and returns the read position after its arguments. */
export function fx(op: number, p: number, lg: Legato, v1: boolean): number {
  switch (op) {
    case 0xcc:
      lg.start(false);
      return p;
    case 0xd0:
      if (v1) lg.start(true);
      return p;
    case 0xda:
      // Portamento turns legato on; the glide itself isn't played (no FF7 or PE1 song uses it).
      lg.start(false);
      return p + 1;
  }
  // CB, CD, D1 and DB end it.
  lg.end();
  return p;
}
