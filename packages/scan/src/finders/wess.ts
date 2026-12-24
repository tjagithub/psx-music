// Williams WESS: an "SPSX" module (.WMD) plays on the samples of the .LCD files in its game folder.
import {parseLcd, parseWmd} from "@psx/formats/wess";
import {buildTimeline} from "@psx/formats/timeline";
import {vbFit} from "@psx/formats/vab";
import type {ScanCtx, ScanResult} from "../types";
import type {Source} from "../sources";
import {type Finder, found} from "../finder";

const top = (p: string): string => p.match(/^[^\\/]+(?=[\\/])/)?.[0] ?? "";
const dir = (p: string): string => p.replace(/[^\\/]*$/, "");
const LCD = /\.LCD$/i;

/** The game folder's .LCD files: from the disc, else among the loose files. */
async function lcdFiles(src: Source, ctx: ScanCtx, where: ReturnType<ScanCtx["place"]>) {
  // The game loads several .LCD files at once (Doom: effects, the map's sounds, the level's music).
  const home = top(where.file) || dir(where.file);
  const onDisc = (ctx.files?.() ?? ctx.siblings?.(where) ?? []).filter(
    (f) => LCD.test(f.path) && (top(f.path) || dir(f.path)) === home && f.size <= 1 << 21,
  );
  return onDisc.length > 0
    ? onDisc.map((f) => ({path: f.path, read: () => src.read(f.offset, f.size)}))
    : ((await ctx.loose?.(LCD)) ?? []).map((f) => ({path: f.path, read: async () => f.data}));
}

/** The samples by id, and the names of the files that hold any. */
async function lcdSamples(files: Awaited<ReturnType<typeof lcdFiles>>, sizes: number[]) {
  const data = new Map<number, Uint8Array>();
  const from: string[] = [];
  const reads = await Promise.all(files.map((f) => f.read()));
  for (const [i, f] of files.entries()) {
    const d = reads[i];
    const list = parseLcd(d, sizes);
    if (!list) continue;
    from.push(f.path.replace(/^.*[\\/]/, ""));
    for (const s of list) data.set(s.id, d.subarray(s.offset, s.offset + sizes[s.id]));
  }
  return {data, from};
}

async function scanWmd(src: Source, off: number, ctx: ScanCtx, out: ScanResult): Promise<void> {
  const where = ctx.place(off);
  const m = parseWmd(await src.read(off, Math.min(where.fileSize ?? 1 << 20, 1 << 20)), 0);
  if (!m) return;
  const {data, from} = await lcdSamples(await lcdFiles(src, ctx, where), m.sampleSizes);
  if (data.size === 0) return;
  const vagOffsets = [0];
  const vagSizes = [0];
  let acc = 0;
  m.sampleSizes.forEach((_, id) => {
    const size = data.get(id)?.length ?? 0;
    vagOffsets.push(acc);
    vagSizes.push(size);
    acc += size;
  });
  const vb = new Uint8Array(acc);
  for (const [id, d] of data) vb.set(d, vagOffsets[id + 1]);
  // Tones whose sample is not on the disc cannot sound; dropping them keeps pairing coverage honest.
  const programs = m.programs.map((p) => {
    const tones = p?.tones.filter((t) => data.has(t.vag - 1)) ?? [];
    return p && tones.length > 0 ? {...p, tones} : null;
  });
  const extra = {format: "WESS", family: "wess"};
  out.banks.push({
    ...found(where, extra, ctx.origin, off),
    programs,
    vagOffsets,
    vagSizes,
    mvol: 127,
    vb,
    vbFrom: from.join(" + "),
    fit: vbFit(vb, 0, {vagOffsets, vagSizes}),
    tag: off,
  });
  for (const s of m.seqs) {
    if (![...s.samples].every((id) => data.has(id))) continue;
    const song = s.loops && buildTimeline(s.seq, 1, 0).duration >= 10;
    out.seqs.push({
      ...found(where, extra, ctx.origin, off),
      seq: s.seq,
      tag: off,
      part: song
        ? {set: "Songs", name: "Song " + s.index}
        : {set: "Sound effects", name: "SFX " + s.index},
    });
  }
}

export const wess: Finder = {
  name: "wess",
  version: 1,
  sigs: ["SPSX"],
  start: (src, ctx, out) => ({hit: (off) => scanWmd(src, off, ctx, out)}),
};
