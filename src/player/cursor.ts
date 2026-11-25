import { LOOP_END, LOOP_START, type SeqEvent, type Sequence } from '../formats/seq';

/** Walks a sequence's events, following libsnd loop markers. */
export class SeqCursor {
  idx = 0;
  passes = 0;
  infinite = false;
  private loopIdx = -1;
  private loopLeft = 0;

  constructor(readonly seq: Sequence) {}

  get event(): SeqEvent | null {
    return this.idx < this.seq.events.length ? this.seq.events[this.idx] : null;
  }

  /** Moves past the current event. Returns true when it jumped back to a loop start. */
  next(): boolean {
    const e = this.seq.events[this.idx];
    if (e?.kind === LOOP_START) {
      this.loopIdx = this.idx;
      this.loopLeft = e.a;
      this.infinite = e.a === 0 || e.a === 127;
    } else if (e?.kind === LOOP_END && this.loopIdx >= 0) {
      this.passes++;
      if (this.infinite || --this.loopLeft > 0) {
        this.idx = this.loopIdx + 1;
        return true;
      }
      this.loopIdx = -1;
      this.infinite = false;
    }
    this.idx++;
    return false;
  }
}
