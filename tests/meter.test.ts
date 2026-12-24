import {describe, expect, test} from "bun:test";
import {NOTE_OFF, NOTE_ON, type SeqEvent, type Sequence} from "@psx/formats/seq";
import {meterOf} from "@psx/formats/meter";

/**
 * A song with a bass note on every bar's first beat and a melody note on every beat; lead = ticks
 * before beat 0.
 */
function song(perBar: number, bars: number, lead = 0, pickup = 0): Sequence {
  const events: SeqEvent[] = [];
  let last = 0;
  const at = (tick: number, kind: number, a: number, b = 0) => {
    events.push({delta: tick - last, kind, ch: kind === NOTE_ON && a < 50 ? 1 : 0, a, b});
    last = tick;
  };
  for (let k = 0; k < bars * perBar + pickup; k++) {
    const t = lead + k * 480;
    if ((k - pickup) % perBar === 0 && k >= pickup) at(t, NOTE_ON, 36, 110);
    at(t, NOTE_ON, 72, 70);
    at(t + 400, NOTE_OFF, 72);
    if ((k - pickup) % perBar === 0 && k >= pickup) at(t + 400, NOTE_OFF, 36);
  }
  return {resolution: 480, tempo: 500000, beats: 0, events, byteLength: 0};
}

/** Bass notes with these gaps (in beats), repeated, and a melody note on every beat. */
function cycle(gaps: number[], reps: number, skip = 0): Sequence {
  const marks: {t: number; a: number}[] = [];
  let t = 0;
  for (let r = 0; r < reps; r++)
    for (const g of gaps) {
      marks.push({t, a: 36});
      t += g * 480;
    }
  for (let k = 0; k * 480 < t; k++) marks.push({t: k * 480, a: 72});
  marks.sort((x, y) => x.t - y.t || x.a - y.a);
  const kept = marks.filter((m) => m.a > 50 || m !== marks.find((x) => x.a < 50) || !skip);
  let last = 0;
  const events: SeqEvent[] = kept.map((m) => {
    const delta = m.t - last;
    last = m.t;
    return {delta, kind: NOTE_ON, ch: m.a < 50 ? 1 : 0, a: m.a, b: 90};
  });
  return {resolution: 480, tempo: 500000, beats: 0, events, byteLength: 0};
}

describe("meter", () => {
  test("a time signature in the file wins", () => {
    expect(meterOf({...song(3, 8), beats: 4})).toEqual({
      beat: 480,
      perBar: 4,
      offset: 0,
      note: 4,
      guessed: false,
    });
    expect(meterOf({...song(3, 8), beats: 7, beatNote: 8})).toMatchObject({
      beat: 240,
      perBar: 7,
      note: 8,
    });
    expect(meterOf({...song(3, 8), beats: 1})).toMatchObject({perBar: 3, guessed: true});
  });

  test("guesses 3 or 4 beats from the bass downbeats", () => {
    expect(meterOf(song(3, 16))).toMatchObject({beat: 480, perBar: 3, offset: 0, guessed: true});
    expect(meterOf(song(4, 16))).toMatchObject({beat: 480, perBar: 4, offset: 0});
  });

  test("finds a late start and a pickup beat", () => {
    expect(meterOf(song(3, 16, 10)).offset).toBe(10);
    expect(meterOf(song(4, 16, 0, 1)).offset % (4 * 480)).toBe(480);
  });

  test("reads bars from a repeating bass rhythm", () => {
    expect(meterOf(cycle([2, 1], 30))).toMatchObject({perBar: 3, offset: 0});
    expect(meterOf(cycle([3, 2, 3, 3], 30))).toMatchObject({perBar: 11, offset: 0, note: 8});
    expect(meterOf(cycle([1, 3], 30, 1))).toMatchObject({perBar: 4, offset: 480});
  });

  test("stays quick on a very long bass part", () => {
    const from = performance.now();
    expect(meterOf(cycle([1], 200_000))).toMatchObject({beat: 480});
    expect(performance.now() - from).toBeLessThan(5000);
  });

  test("halves the beat for a slow timebase", () => {
    expect(meterOf({...song(4, 16), tempo: 1_100_000}).beat).toBe(240);
  });
});
