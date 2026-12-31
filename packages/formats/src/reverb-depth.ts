import {REVERB_DEPTH, type SeqEvent} from "./seq";

/** Returns the first depth a song sets, and drops its depth events if they never change it. */
export function settleDepth(events: SeqEvent[]): number | undefined {
  const depths = events.filter((e) => e.kind === REVERB_DEPTH).map((e) => e.a);
  if (new Set(depths).size !== 1) return depths[0];
  let owed = 0;
  let n = 0;
  for (const e of events) {
    if (e.kind === REVERB_DEPTH) owed += e.delta;
    else {
      e.delta += owed;
      owed = 0;
      events[n++] = e;
    }
  }
  events.length = n;
  return depths[0];
}
