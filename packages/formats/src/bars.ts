/** Bars of one length, from a downbeat; bar is the number of the first one. */
export interface Section {
  tick: number;
  len: number;
  bar: number;
}

/** Collects a song's own bar lengths (BAR events) while its events are walked, loops included. */
export class BarMap {
  private readonly list: {tick: number; len: number}[] = [];
  private saved = {phase: 0, len: 0};

  /** Lead: how late the notes are against the bar events. */
  constructor(
    private readonly resolution: number,
    private readonly lead = 0,
  ) {}

  /** Bars of this length start here. */
  set(tick: number, len: number): void {
    const s = this.list.at(-1);
    if (s?.tick === tick) s.len = len;
    else this.list.push({tick, len});
  }

  loopStart(tick: number): void {
    const s = this.list.at(-1);
    if (s) this.saved = {phase: (tick - s.tick) % s.len, len: s.len};
  }

  /** After a jump back to the loop start, the place in the bar is the one it had there. */
  jump(tick: number): void {
    const {phase, len} = this.saved;
    if (len) this.list.push({tick: tick - phase, len});
  }

  /** The sections with their bar numbers; a short first bar is a pickup, bar 0. */
  sections(): Section[] {
    const [a, b] = this.list;
    let bar = b && b.tick - a.tick <= a.len && a.len < b.len ? 0 : 1;
    return this.list.map((s, i) => {
      const own = {tick: s.tick + this.lead, len: s.len, bar};
      const next = this.list[i + 1];
      if (next) bar += barsIn(s.tick, s.len, next.tick, this.resolution);
      return own;
    });
  }
}

/** Bars that start before the next section; one that starts just before it is the same downbeat. */
export const barsIn = (tick: number, len: number, end: number, resolution: number): number =>
  Math.max(1, Math.ceil((end - tick - resolution / 8) / len));
