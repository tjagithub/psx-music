// Metal Gear Solid wave banks: .sw files inside STAGE.DIR, which has no signature to sweep for.
import {
  type MgsWaves,
  parseStageFolder,
  parseSe,
  parseStageList,
  parseSw,
  silent,
  STAGE_SECTOR,
  stageListSize,
} from "@psx/formats/mgs-sound";
import {type Program, vbFit} from "@psx/formats/vab";
import type {Source} from "../sources";
import type {ScanCtx, ScanResult} from "../types";
import {type DiscFile, type Finder, fnv, found} from "../finder";

const program = ({offset: _, ...inst}: MgsWaves["entries"][number], i: number): Program => ({
  index: i,
  mvol: 127,
  prior: 0,
  mode: 0,
  mpan: 64,
  tones: [
    Object.assign(
      {prior: 0, mode: 0, min: 0, max: 127, vibW: 0, vibT: 0, porW: 0, porT: 0},
      {pbmin: 2, pbmax: 2, prog: i, vag: i + 1},
      inst,
    ),
  ],
});

/** The notes effects play on the bank's programs; program i is driver instrument first + i. */
function keysOf(first: number, programs: (Program | null)[], played: Map<number, number[]>) {
  const keys = new Map<number, number[]>();
  programs.forEach((p, i) => {
    const notes = p && played.get(first + i);
    if (notes) keys.set(i, notes);
  });
  return keys;
}

/** A bank with one program per audible instrument, numbered as in the game; null if none is. */
function layout({entries, body}: MgsWaves) {
  const starts = [...new Set(entries.map((e) => e.offset)), body.length].sort((a, b) => a - b);
  const sizes = entries.map((e) => {
    const end = starts[starts.indexOf(e.offset) + 1];
    return silent(body.subarray(e.offset, end)) ? 0 : end - e.offset;
  });
  if (!sizes.some(Boolean)) return null;
  const vagOffsets = [0, ...entries.map((e) => e.offset)];
  const vagSizes = [0, ...sizes];
  const programs = Array.from({length: 128}, (_, i) => (sizes[i] ? program(entries[i], i) : null));
  return {programs, vagOffsets, vagSizes};
}

interface Listed {
  bank: ScanResult["banks"][number];
  first: number;
  /** Effect notes of every stage that loads this bank. */
  played: Map<number, number[]>;
}

async function scanStages(src: Source, dir: DiscFile, ctx: ScanCtx, out: ScanResult) {
  const size = stageListSize(await src.read(dir.offset, 4));
  if (!size) return;
  const seen = new Map<number, Listed | null>();
  // the common bank stays loaded, so every stage's effects reach it
  const all = new Map<number, number[]>();
  for (const folder of parseStageList(await src.read(dir.offset, size))) {
    // optilint-disable-next-line await-in-loop -- folders are read in disc order
    const table = await src.read(dir.offset + folder.offset, STAGE_SECTOR);
    const files = parseStageFolder(table, folder.offset).filter(
      (f) => f.offset + f.size <= dir.size,
    );
    const played = new Map<number, number[]>();
    for (const f of files.filter((f) => f.kind === "se")) {
      // optilint-disable-next-line await-in-loop -- one file at a time
      const data = await src.read(dir.offset + f.offset, f.size);
      parseSe(data, played);
      parseSe(data, all);
    }
    for (const f of files.filter((f) => f.kind === "sw")) {
      // optilint-disable-next-line await-in-loop -- one bank at a time
      const data = await src.read(dir.offset + f.offset, f.size);
      // stages repeat each other's banks
      const key = fnv(data);
      let listed = seen.get(key);
      if (listed === undefined) {
        listed = addBank(data, folder.name, dir.offset + f.offset, dir.path, ctx, out);
        seen.set(key, listed);
      }
      for (const [i, notes] of played)
        listed?.played.set(i, [...(listed.played.get(i) ?? []), ...notes]);
    }
  }
  for (const l of seen.values())
    if (l) l.bank.keys = keysOf(l.first, l.bank.programs, l.first ? l.played : all);
}

function addBank(
  data: Uint8Array,
  folder: string,
  offset: number,
  path: string,
  ctx: ScanCtx,
  out: ScanResult,
): Listed | null {
  const waves = parseSw(data);
  if (!waves || waves.entries.length > 128) return null;
  const samples = layout(waves);
  if (!samples) return null;
  const where = {...ctx.place(offset), entry: folder + " " + waves.first};
  const bank = {
    ...found(where, {format: "MGS wave bank", family: "mgs"}, ctx.origin, offset),
    ...samples,
    mvol: 127,
    vb: waves.body,
    vbFrom: path,
    fit: vbFit(waves.body, 0, samples),
  };
  out.banks.push(bank);
  return {bank, first: waves.first, played: new Map()};
}

export const mgs: Finder = {
  name: "mgs",
  sigs: [],
  start: (src, ctx, out) => ({
    hit: async () => {},
    async finish() {
      const dirs = ctx.files?.().filter((f) => /(^|\/)STAGE\.DIR(;1)?$/i.test(f.path)) ?? [];
      // optilint-disable-next-line await-in-loop -- a disc has one
      for (const dir of dirs) await scanStages(src, dir, ctx, out);
    },
  }),
};
