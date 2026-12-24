// Metal Gear Solid sound: the wave banks and songs inside STAGE.DIR, which has no signature.
import {parseSeEffects, parseSm} from "@psx/formats/mgs-song";
import {
  type MgsWaves,
  parseStageFolder,
  parseSe,
  parseStageList,
  parseSw,
  STAGE_SECTOR,
  stageListSize,
} from "@psx/formats/mgs-sound";
import {DRUMS, DRUMS_US} from "@psx/formats/mgs-track";
import {PROGRAM, type Sequence} from "@psx/formats/seq";
import {vbFit} from "@psx/formats/vab";
import type {Source} from "../sources";
import type {FoundBank, ScanCtx, ScanResult, SongUse} from "../types";
import {type DiscFile, type Finder, fnv, found} from "../finder";
import {merge} from "./mgs-bank";

const MGS = {format: "MGS wave bank", family: "mgs"};
const SONG = {format: "MGS song", family: "mgs"};
const EFFECT = {format: "MGS effect", family: "mgs"};

interface Wave {
  waves: MgsWaves;
  key: number;
  offset: number;
}

interface Stage {
  name: string;
  waves: Wave[];
  songs: {data: Uint8Array; offset: number}[];
  effects: {data: Uint8Array; offset: number}[];
  /** Notes the stage's effects play, per instrument. */
  played: Map<number, number[]>;
}

async function readStage(
  src: Source,
  dir: DiscFile,
  folder: {name: string; offset: number},
  all: Map<number, number[]>,
  drums: number,
): Promise<Stage> {
  const table = await src.read(dir.offset + folder.offset, STAGE_SECTOR);
  const stage: Stage = {name: folder.name, waves: [], songs: [], effects: [], played: new Map()};
  for (const f of parseStageFolder(table, folder.offset)) {
    if (f.offset + f.size > dir.size || !["se", "sm", "sw"].includes(f.kind)) continue;
    const offset = dir.offset + f.offset;
    // optilint-disable-next-line await-in-loop -- one file at a time, in disc order
    const data = await src.read(offset, f.size);
    if (f.kind === "se") {
      stage.effects.push({data, offset});
      parseSe(data, stage.played, drums);
      parseSe(data, all, drums);
    } else if (f.kind === "sm") stage.songs.push({data, offset});
    else {
      const waves = parseSw(data);
      if (waves) stage.waves.push({waves, key: fnv(data), offset});
    }
  }
  return stage;
}

interface Listed {
  bank: FoundBank;
  /** Effect notes of every stage that has this set of banks loaded. */
  played: Map<number, number[]>;
}

/** The bank for a stage: the common waves plus its own, listed once per distinct set. */
function stageBank(
  stage: Stage,
  common: Wave,
  seen: Map<string, Listed>,
  place: {ctx: ScanCtx; path: string; out: ScanResult},
): Listed | null {
  const own = stage.waves
    .filter((w) => w.waves.first)
    .sort((a, b) => a.waves.first - b.waves.first);
  const set = [common, ...own];
  const key = set.map((w) => w.key).join();
  const known = seen.get(key);
  if (known) return known;
  const samples = merge(set.map((w) => w.waves));
  if (!samples) return null;
  const {ctx, path, out} = place;
  const {offset} = own[0] ?? common;
  const where = {...ctx.place(offset), entry: own.length > 0 ? stage.name : "init"};
  const bank: FoundBank = {
    ...found(where, MGS, ctx.origin, offset),
    ...samples,
    mvol: 127,
    vbFrom: path,
    fit: vbFit(samples.vb, 0, samples),
    tag: offset,
  };
  out.banks.push(bank);
  const listed = {bank, played: new Map<number, number[]>()};
  seen.set(key, listed);
  return listed;
}

/** What a song sounds like: its events and the banks of the instruments it uses. */
function songKey(seq: Sequence, waves: Wave[]): string {
  const used = waves.filter((w) =>
    seq.events.some(
      (e) =>
        e.kind === PROGRAM && e.a >= w.waves.first && e.a < w.waves.first + w.waves.entries.length,
    ),
  );
  const events = fnv(new TextEncoder().encode(JSON.stringify(seq.events)));
  return [events, ...used.map((w) => w.key)].join();
}

interface Kind {
  type: typeof SONG;
  label: string;
  /** The first slot number. */
  first: number;
  files: (stage: Stage) => Stage["songs"];
  parse: (d: Uint8Array, drums: number) => (Sequence | null)[];
}
const SONGS: Kind = {type: SONG, label: "Song", first: 1, files: (s) => s.songs, parse: parseSm};
const EFFECTS: Kind = {
  type: EFFECT,
  label: "Effect",
  first: 128,
  files: (s) => s.effects,
  parse: parseSeEffects,
};

function addSeqs(
  kind: Kind,
  stage: Stage,
  tag: number,
  taken: Map<string, SongUse[]>,
  waves: Wave[],
  place: {ctx: ScanCtx; out: ScanResult; drums: number},
) {
  const {ctx, out} = place;
  for (const {data, offset} of kind.files(stage))
    kind.parse(data, place.drums).forEach((seq, i) => {
      if (!seq) return;
      const key = kind.label + songKey(seq, waves);
      const slot = kind.first + i;
      const use = {stage: stage.name, slot};
      const known = taken.get(key);
      if (known) return void known.push(use);
      const uses = [use];
      taken.set(key, uses);
      const where = {...ctx.place(offset), entry: stage.name};
      const part = {set: stage.name, name: kind.label + " " + slot};
      out.seqs.push({...found(where, kind.type, ctx.origin, offset), seq, tag, part, uses});
    });
}

/**
 * The European and original Japanese (SLPM_861) discs use 0x4E; later ones use the decompilation's
 * base.
 */
function drumBase(ctx: ScanCtx): number {
  const exe = ctx.files?.().find((f) => /(^|\/)S[CL][EPU][SMS]_\d+\.\d+/i.test(f.path));
  return exe && !/(^|\/)(S[CL]ES_|SLPM_861\.)/i.test(exe.path) ? DRUMS_US : DRUMS;
}

async function scanStages(src: Source, dir: DiscFile, ctx: ScanCtx, out: ScanResult) {
  const drums = drumBase(ctx);
  const size = stageListSize(await src.read(dir.offset, 4));
  if (!size) return;
  // the common bank stays loaded, so every stage's effects reach it
  const all = new Map<number, number[]>();
  const stages: Stage[] = [];
  for (const folder of parseStageList(await src.read(dir.offset, size)))
    // optilint-disable-next-line await-in-loop -- folders are read in disc order
    stages.push(await readStage(src, dir, folder, all, drums));
  const common = stages.flatMap((s) => s.waves).find((w) => !w.waves.first);
  if (!common) return;
  const seen = new Map<string, Listed>();
  const taken = new Map<string, SongUse[]>();
  const place = {ctx, path: dir.path, out, drums};
  for (const stage of stages) {
    if (stage.waves.length === 0 && stage.songs.length === 0) continue;
    const listed = stageBank(stage, common, seen, place);
    if (!listed) continue;
    for (const [i, notes] of stage.played)
      listed.played.set(i, [...(listed.played.get(i) ?? []), ...notes]);
    for (const kind of [SONGS, EFFECTS])
      addSeqs(kind, stage, listed.bank.tag!, taken, [common, ...stage.waves], place);
  }
  for (const {bank, played} of seen.values()) bank.keys = keysOf(bank, played, all);
}

/** The notes effects play on the bank's programs: any stage's for the common ones. */
function keysOf(bank: FoundBank, own: Map<number, number[]>, all: Map<number, number[]>) {
  const keys = new Map<number, number[]>();
  bank.programs.forEach((p, i) => {
    const notes = p && (i < 128 ? all : own).get(i);
    if (notes) keys.set(i, notes);
  });
  return keys;
}

export const mgs: Finder = {
  name: "mgs",
  version: 1,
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
