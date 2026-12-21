// The nested repeats of an AKAO track: four levels, used in a ring.

export class AkaoRepeats {
  private layer = 0;
  private readonly begin = [0, 0, 0, 0];
  private readonly count = [0, 0, 0, 0];
  private readonly broke = [false, false, false, false];

  /** 0xC8: a repeat starts at p. */
  open(p: number): void {
    this.layer = (this.layer + 1) & 3;
    this.begin[this.layer] = p;
    this.count[this.layer] = 0;
    this.broke[this.layer] = false;
  }

  /** 0xC9 at p: where to go on until the repeat has played n times. */
  close(n: number, p: number): number {
    if (++this.count[this.layer] !== n) return this.begin[this.layer];
    this.layer = (this.layer - 1) & 3;
    return p;
  }

  /** 0xCA: repeats again; without a break inside, that never ends. */
  again(): {to: number; forever: boolean} {
    this.count[this.layer]++;
    return {to: this.begin[this.layer], forever: !this.broke[this.layer]};
  }

  /** A break inside the repeat: true on pass n, where it also closes the repeat if asked. */
  breaks(n: number, close: boolean): boolean {
    this.broke[this.layer] = true;
    if (this.count[this.layer] + 1 !== n) return false;
    if (close) this.layer = (this.layer - 1) & 3;
    return true;
  }
}
