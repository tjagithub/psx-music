import {describe, expect, test} from "bun:test";
import {findLoop, type Timed} from "@psx/formats/aad-loop";
import {CC, NOTE_ON} from "@psx/formats/seq";

const SEC = 1e6;
const RUN = 100 * SEC;
const at = (sec: number, kind: number, ch: number, a: number, b: number): Timed => ({
  us: sec * SEC,
  tick: 0,
  kind,
  ch,
  a,
  b,
});

/** A channel that plays its keys one a second, over and over, from a given second. */
const part = (ch: number, keys: number[], from = 0): Timed[] =>
  Array.from({length: 100 - from}, (_, i) => at(from + i, NOTE_ON, ch, keys[i % keys.length], 100));
const song = (...parts: Timed[][]): Timed[] => parts.flat().sort((x, y) => x.us - y.us);

describe("AAD loop", () => {
  test("is one pass from the start, not the second pass", () => {
    const loop = findLoop(song(part(0, [60, 62, 64, 65]), part(1, [40, 41])), RUN);
    expect(loop).toEqual({from: 0, to: 4 * SEC, loose: 0});
  });

  test("is long enough for parts of different lengths", () => {
    const loop = findLoop(song(part(0, [60, 62, 64, 65]), part(1, [40, 41, 42])), RUN);
    expect(loop).toEqual({from: 0, to: 12 * SEC, loose: 0});
  });

  test("starts after what plays only once", () => {
    const intro = [at(0.5, NOTE_ON, 1, 70, 100), at(7.5, NOTE_ON, 1, 71, 100)];
    const loop = findLoop(song(part(0, [60, 62, 64, 65]), intro), RUN);
    expect(loop).toEqual({from: 7.5 * SEC, to: 11.5 * SEC, loose: 0});
  });

  test("follows most parts when one never fits", () => {
    const odd = part(2, [30, ...Array<number>(36).fill(31)]);
    const loop = findLoop(song(part(0, [60, 62, 64, 65]), part(1, [40, 41]), odd), RUN);
    expect(loop).toEqual({from: 0, to: 4 * SEC, loose: 1});
  });

  test("takes pan 63 and 64 as the same centre, but hears another volume", () => {
    const keys = [60, 62, 64, 65];
    const pan = [at(0, CC, 0, 10, 63), ...part(0, keys), at(2.5, CC, 0, 10, 64)];
    expect(findLoop(song(pan), RUN)?.from).toBe(0);
    const volume = [...part(0, keys), at(2.5, CC, 0, 7, 50)];
    expect(findLoop(song(volume), RUN)?.from).toBe(2 * SEC);
  });
});
