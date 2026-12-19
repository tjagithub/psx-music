// Metal Gear Solid wave banks: .sw files inside STAGE.DIR, which has no signature to sweep for.
import {
  type MgsWaves,
  parseStageFolder,
  parseStageList,
  parseSw,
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

/** A bank with one program per instrument; slot 0 of the sample table is empty, as in a VAB. */
function layout({entries, body}: MgsWaves) {
  const starts = [...new Set(entries.map((e) => e.offset)), body.length].sort((a, b) => a - b);
  const vagOffsets = [0, ...entries.map((e) => e.offset)];
  const vagSizes = [0, ...entries.map((e) => starts[starts.indexOf(e.offset) + 1] - e.offset)];
  const programs = Array.from({length: 128}, (_, i) =>
    i < entries.length ? program(entries[i], i) : null,
  );
  return {programs, vagOffsets, vagSizes};
}

async function scanStages(src: Source, dir: DiscFile, ctx: ScanCtx, out: ScanResult) {
  const size = stageListSize(await src.read(dir.offset, 4));
  if (!size) return;
  const seen = new Set<number>();
  for (const folder of parseStageList(await src.read(dir.offset, size))) {
    // optilint-disable-next-line await-in-loop -- folders are read in disc order
    const table = await src.read(dir.offset + folder.offset, STAGE_SECTOR);
    for (const f of parseStageFolder(table, folder.offset)) {
      if (f.kind !== "sw" || f.offset + f.size > dir.size) continue;
      // optilint-disable-next-line await-in-loop -- one bank at a time
      const data = await src.read(dir.offset + f.offset, f.size);
      // stages repeat each other's banks
      const key = fnv(data);
      const waves = seen.has(key) ? null : parseSw(data);
      seen.add(key);
      if (!waves || waves.entries.length > 128) continue;
      const bank = layout(waves);
      const where = ctx.place(dir.offset + f.offset);
      const entry = folder.name + " " + waves.first;
      out.banks.push({
        ...found(
          {...where, entry},
          {format: "MGS wave bank", family: "mgs"},
          ctx.origin,
          dir.offset + f.offset,
        ),
        ...bank,
        mvol: 127,
        vb: waves.body,
        vbFrom: dir.path,
        fit: vbFit(waves.body, 0, bank),
      });
    }
  }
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
