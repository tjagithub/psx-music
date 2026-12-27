// The wave banks a Metal Gear Solid stage has loaded, merged into one bank numbered as the game is.
import {type MgsWaves, silent} from "@psx/formats/mgs-sound";
import type {Program} from "@psx/formats/vab";

/** Instrument numbers the three banks share: common from 0, the stage's from 128 and 192. */
const INSTRUMENTS = 256;

const program = ({offset: _, ...inst}: MgsWaves["entries"][number], i: number, vag: number) => ({
  index: i,
  mvol: 127,
  prior: 0,
  mode: 0,
  mpan: 64,
  tones: [
    Object.assign(
      {prior: 0, mode: 0, min: 0, max: 127, vibW: 0, vibT: 0, porW: 0, porT: 0},
      {pbmin: 2, pbmax: 2, prog: i, vag},
      inst,
    ),
  ],
});

/** One program per audible instrument, over the joined sample data; null if none is audible. */
export function merge(banks: MgsWaves[]) {
  const vb = new Uint8Array(banks.reduce((n, b) => n + b.body.length, 0));
  const programs: (Program | null)[] = Array.from({length: INSTRUMENTS}, () => null);
  const vagOffsets = [0];
  const vagSizes = [0];
  let base = 0;
  for (const {first, entries, body, drums} of banks) {
    vb.set(body, base);
    const starts = [...new Set(entries.map((e) => e.offset)), body.length].sort((a, b) => a - b);
    entries.forEach((e, n) => {
      const end = starts[starts.indexOf(e.offset) + 1];
      const drum = drums && n >= drums.from;
      const i = drum ? drums.first + n - drums.from : first + n;
      if ((!drum && i >= INSTRUMENTS) || silent(body.subarray(e.offset, end))) return;
      programs[i] = program(e, i, vagOffsets.length);
      vagOffsets.push(base + e.offset);
      vagSizes.push(end - e.offset);
    });
    base += body.length;
  }
  return vagOffsets.length > 1 ? {programs, vagOffsets, vagSizes, vb} : null;
}
