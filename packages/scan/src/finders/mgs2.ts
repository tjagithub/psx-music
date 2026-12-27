// Metal Gear Solid 2 music, from the STAGE.DAT and STAGE2.DAT of a DVD (docs/konami-mgs2.md).
import {silent} from "@psx/formats/mgs-sound";
import {mgs2Entry} from "@psx/formats/mgs2-bank";
import {MGS2_DRUMS} from "@psx/formats/mgs2-track";
import {PROGRAM, type Sequence} from "@psx/formats/seq";
import {vbFit} from "@psx/formats/vab";
import {type DiscFile, type Finder, fnv, found} from "../finder";
import {
  alertName,
  alertSongs,
  menuStage,
  type Part,
  PARTS,
  partOf,
  placeOf,
  songNames,
  songTitle,
  storyDigit,
} from "../mgs2-names";
import {type Mgs2Bank, type Mgs2Pack, mgs2Packs, type StagePacks} from "../mgs2-packs";
import type {Source} from "../sources";
import type {FoundBank, FoundSeq, ScanCtx, ScanResult, SongUse} from "../types";
import {merge} from "./mgs-bank";

const BANK = {format: "MGS2 wave bank", family: "mgs2"};
const SONG = {format: "MGS2 song", family: "mgs2"};
const STAGE_FILE = /(^|\/)STAGE2?\.DAT(;1)?$/i;

/** The part of the game a stage is in; each has its own instruments 0 to 127 loaded. */
type Area = "tanker" | "plant" | "other";
const STORY_PARTS: Record<Area, Part> = {tanker: "Tanker", plant: "Plant", other: "Other"};
const range = (from: number, to: number) => Array.from({length: to - from + 1}, (_, i) => from + i);
/** Instruments that only the Tanker's common bank replaces, and those title and VR banks lack. */
const TANKER = range(37, 43);
const STORY = range(5, 36);

/** Instruments the songs choose; one that starts part-way into its sample counts as itself. */
const usedBy = (songs: (Sequence | null)[]): Set<number> =>
  new Set(
    songs.flatMap(
      (s) =>
        s?.events.flatMap((e) =>
          e.kind === PROGRAM ? [s.instruments?.[e.a]?.[0].prog ?? e.a] : [],
        ) ?? [],
    ),
  );

/** Where a pack's songs play, by the stage's name, else by the instruments they use. */
export function areaOf(stage: string, songs: (Sequence | null)[]): Area {
  const digit = storyDigit(stage);
  if (digit) return digit === "0" ? "tanker" : "plant";
  const used = usedBy(songs);
  if (TANKER.filter((i) => used.has(i)).length > 1) return "tanker";
  return STORY.some((i) => used.has(i)) ? "plant" : "other";
}

/** The area a common bank is for: the Tanker's is longer, and the title's lacks instruments. */
function areaFor({waves: {entries, body}}: Mgs2Bank): Area {
  if (entries.length > 128) return "tanker";
  return STORY.some((i) => silent(body.subarray(entries[i].offset))) ? "other" : "plant";
}

/** Whether most of a song's instruments have blank samples in the pack's own bank. */
export function isBlank(song: Sequence, {waves}: Pick<Mgs2Bank, "waves">): boolean {
  const used = [...usedBy([song])];
  const blank = used.filter((i) => {
    if (i < waves.first || i >= MGS2_DRUMS) return false;
    const entry = mgs2Entry(waves, i);
    return !entry || silent(waves.body.subarray(entry.offset));
  });
  return blank.length * 2 > used.length;
}

/** A pack with its common bank and what tells each song from others. */
interface Keyed {
  pack: Mgs2Pack;
  common: Mgs2Bank;
  /** Null for a slot without a song, or with one that is not listed. */
  keys: (string | null)[];
}

/** What is listed so far for the STAGE files of one folder. */
class Listing {
  private readonly commons = new Map<Area, Mgs2Bank>();
  private readonly banks = new Map<number, FoundBank | null>();
  private readonly samples = new Map<string, number>();
  private readonly heard = new WeakMap<Sequence, {events: number; used: number[]}>();
  private readonly taken = new Map<string, SongUse[]>();
  private readonly seqs: FoundSeq[] = [];
  /** The alert sets by their songs' keys. */
  private readonly alerts = new Map<string, string>();

  constructor(
    private readonly ctx: ScanCtx,
    private readonly out: ScanResult,
    /** The one list the songs of all the files make. */
    private readonly list: string,
  ) {}

  addCommons(stages: StagePacks[]): void {
    for (const {bank} of stages.flatMap((s) => s.packs)) {
      if (bank.waves.first !== 0 || bank.waves.entries.length < 128) continue;
      const area = areaFor(bank);
      if (!this.commons.has(area)) this.commons.set(area, bank);
    }
  }

  /** Names the alert sets by the stages of the story that have them. */
  addAlerts(stages: StagePacks[]): void {
    for (const {name, packs} of stages)
      for (const pack of storyDigit(name) ? packs : []) {
        const keyed = this.keyed(name, pack);
        if (keyed) this.alertOf(name, keyed);
      }
  }

  /** The name of a pack's alert set; undefined if it has none. */
  private alertOf(stage: string, {pack, keys}: Keyed): string | undefined {
    const n = alertSongs(pack.songs).length;
    if (n === 0) return undefined;
    const key = keys.slice(0, n).join();
    const known = this.alerts.get(key);
    if (known) return known;
    const base = alertName(stage, pack.songs);
    const same = [...this.alerts.values()].filter((a) => a.startsWith(base)).length;
    const name = same ? base + " (" + (same + 1) + ")" : base;
    this.alerts.set(key, name);
    return name;
  }

  /** Null for a pack without songs, or when no common bank was found. */
  private keyed(stage: string, pack: Mgs2Pack): Keyed | null {
    if (pack.bank.waves.first === 0 || !pack.songs.some(Boolean)) return null;
    const common =
      this.commons.get(areaOf(stage, pack.songs)) ?? this.commons.values().next().value;
    if (!common) return null;
    const listed = (s: Sequence | null) => (s && !isBlank(s, pack.bank) ? s : null);
    const keys = pack.songs.map(listed).map((s) => s && this.songKey(s, common, pack.bank));
    return {pack, common, keys};
  }

  /** Lists a stage's packs; the second and later different ones get a number. */
  addStage({name, packs}: StagePacks, path: string): void {
    const seen = new Set<string>();
    for (const [k, pack] of packs.entries()) {
      const keyed = this.keyed(name, pack);
      if (!keyed || seen.has(keyed.keys.join())) continue;
      seen.add(keyed.keys.join());
      const numbered = seen.size > 1 ? name + " (" + seen.size + ")" : name;
      const stage = menuStage(name, packs.length, k) ?? numbered;
      const bank = this.bank(pack.bank, keyed.common, stage, path);
      if (bank) this.addSongs(keyed, stage, bank.tag!);
    }
  }

  private bank(own: Mgs2Bank, common: Mgs2Bank, stage: string, path: string): FoundBank | null {
    const tag = (own.key ^ common.key) >>> 0;
    const known = this.banks.get(tag);
    if (known !== undefined) return known;
    const samples = merge([common.waves, own.waves]);
    const bank = samples && {
      ...found({...this.ctx.place(own.offset), entry: stage}, BANK, this.ctx.origin, own.offset),
      ...samples,
      mvol: 127,
      vbFrom: path,
      fit: vbFit(samples.vb, 0, samples),
      tag,
    };
    this.banks.set(tag, bank);
    if (bank) this.out.banks.push(bank);
    return bank;
  }

  private addSongs(keyed: Keyed, own: string, tag: number): void {
    const {pack, keys} = keyed;
    const names = songNames(pack.songs, own);
    const alert = this.alertOf(own, keyed);
    const shared = alertSongs(pack.songs).length;
    const named = partOf(own);
    const area = named === "Other" ? STORY_PARTS[areaOf(own, pack.songs)] : named;
    pack.songs.forEach((seq, i) => {
      const key = keys[i];
      // some stages' own song is their alert set's Caution again
      if (!seq || key === null || (i >= shared && keys.indexOf(key) < shared)) return;
      const stage = alert && i < shared ? alert : own;
      const known = this.taken.get(key);
      const slot = i + 1;
      const name = songTitle([...(known ?? []), {stage, slot}]) ?? names[i];
      const partner = stage === own ? alert : undefined;
      const place = placeOf(stage);
      const use: SongUse = {stage, slot, name, part: area, place, list: this.list, with: partner};
      if (known) {
        // cutscenes and the later parts reuse the story's stages: only what is new is listed
        if (named === "Other" || (area !== known[0].part && area !== "Plant")) return;
        if (!known.some((u) => u.stage === stage && u.slot === use.slot)) known.push(use);
        return;
      }
      const uses = [use];
      this.taken.set(key, uses);
      const where = {...this.ctx.place(pack.offset), entry: stage};
      const part = {set: stage, name};
      const item = found(where, SONG, this.ctx.origin, pack.offset);
      this.seqs.push({...item, seq, tag, part, uses});
    });
  }

  /** Hands over the songs, by the part of the game. */
  finish(): void {
    const place = (s: FoundSeq) => PARTS.indexOf(s.uses![0].part as Part);
    this.out.seqs.push(...this.seqs.sort((a, b) => place(a) - place(b)));
  }

  /** What a song sounds like: its events and the samples of the instruments it uses. */
  private songKey(seq: Sequence, common: Mgs2Bank, own: Mgs2Bank): string {
    const {events, used} = this.contents(seq);
    const bankOf = (i: number) => (i >= own.waves.first && i < MGS2_DRUMS ? own : common);
    return [events, ...used.map((i) => this.sample(bankOf(i), i))].join(":");
  }

  /** A hash of a song's events, and its instruments; worked out once, as stages share songs. */
  private contents(seq: Sequence): {events: number; used: number[]} {
    const known = this.heard.get(seq);
    if (known) return known;
    const text = JSON.stringify([seq.events, seq.instruments]);
    const events = fnv(new TextEncoder().encode(text));
    const got = {events, used: [...usedBy([seq])].sort((a, b) => a - b)};
    this.heard.set(seq, got);
    return got;
  }

  private sample({key, waves}: Mgs2Bank, inst: number): number {
    const id = key + ":" + inst;
    const known = this.samples.get(id);
    if (known !== undefined) return known;
    const entry = mgs2Entry(waves, inst);
    if (!entry) return 0;
    const {offset, ...rest} = entry;
    // up to the block with the end flag
    let end = offset;
    while (end < waves.body.length && !(waves.body[end + 1] & 1)) end += 16;
    const h =
      fnv(new TextEncoder().encode(JSON.stringify(rest))) ^ fnv(waves.body.subarray(offset, end));
    this.samples.set(id, h);
    return h;
  }
}

const folderOf = (path: string): string => path.replace(/[^/]*$/, "");

async function scanFolder(src: Source, files: DiscFile[], ctx: ScanCtx, out: ScanResult) {
  const read: {path: string; stages: StagePacks[]}[] = [];
  for (const f of files)
    // optilint-disable-next-line await-in-loop -- one large file at a time
    read.push({path: f.path, stages: await mgs2Packs(src, f.offset, f.size)});
  const list = files
    .map((f, i) => (i ? f.path.slice(folderOf(f.path).length) : f.path))
    .join(" + ");
  const listing = new Listing(ctx, out, list);
  for (const {stages} of read) listing.addCommons(stages);
  for (const {stages} of read) listing.addAlerts(stages);
  const all = read.flatMap(({path, stages}) => stages.map((s) => ({s, path})));
  for (const part of PARTS)
    for (const {s, path} of all) if (partOf(s.name) === part) listing.addStage(s, path);
  listing.finish();
}

export const mgs2: Finder = {
  name: "mgs2",
  version: 1,
  sigs: [],
  start: (src, ctx, out) => ({
    hit: async () => {},
    async finish() {
      const all = ctx.files?.() ?? [{path: ctx.origin, offset: 0, size: src.size}];
      const files = all
        .filter((f) => STAGE_FILE.test(f.path))
        .sort((a, b) => a.path.localeCompare(b.path));
      for (const dir of new Set(files.map((f) => folderOf(f.path)))) {
        const group = files.filter((f) => folderOf(f.path) === dir);
        // optilint-disable-next-line await-in-loop -- one folder at a time keeps memory small
        await scanFolder(src, group, ctx, out);
      }
    },
  }),
};
