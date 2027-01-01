import {hex} from "@psx/disc/bytes";
import {buildTimeline, type Timeline} from "@psx/formats/timeline";
import type {Bank} from "../player/types";
import type {FoundTrack} from "@psx/scan/cdda";
import type {Found, FoundBank, FoundSeq, FoundVag, ScanResult} from "@psx/scan/scanner";
import {bankHash, mergeDuplicates, seqHash} from "./dedupe";
import {pairAll} from "./pairing";
import {type Role, roleOf} from "./role";
import {tallyTracks} from "./tracks";

/** Display names: label is unique within the library view, short is unique inside its group. */
export interface Named {
  label: string;
  short: string;
  /** Group heading: container file or directory ('' = none). */
  group: string;
  /** Outer heading: the disc or file it came from, or the game for PSF rips. */
  shelf: string;
}
export interface SongEntry extends FoundSeq, Named {
  id: number;
  timeline: Timeline;
  bankId: number;
  /** The automatic pick, kept so the UI can show it next to a manual choice. */
  autoId: number;
  manual: boolean;
  /** Where identical copies (same events and same bank) were found. */
  copies: string[];
  role?: Role;
}
export interface BankEntry extends FoundBank, Named {
  id: number;
  bank: Bank;
  hash: string;
  copies: string[];
  role?: Role;
}
export interface VagEntry extends FoundVag, Named {
  id: number;
}
/** A Red Book audio track or an XA stream of a disc. */
export interface TrackEntry extends FoundTrack, Named {
  id: number;
}
export interface SourceEntry {
  name: string;
  kind: string;
  error?: string;
  warning?: string;
  tags?: Record<string, string>;
  counts: [number, number, number];
  /** How many of each kind of track it has: "voice clip" → 12. */
  tracks: Map<string, number>;
}

export function toBank(b: FoundBank): Bank {
  return {
    name: b.name,
    mvol: b.mvol,
    programs: b.programs,
    vagOffsets: b.vagOffsets,
    vagSizes: b.vagSizes,
    vb: b.vb,
    lfo: b.lfo,
  };
}

const baseName = (p: string): string => p.replace(/^.*[\\/]/, "");
const dirName = (p: string): string => p.replace(/[^\\/]*$/, "");

/** Names items by container file and order: "DATA01.DAT · Song 3" instead of a raw offset. */
type Nameable = Found & Named & {title?: string; part?: {set: string; name: string}};
/** The names all items of one container file share. */
interface FileNames {
  file: string;
  noun: string;
  count: number;
  /** The file holds just this one item, so its name is the file's. */
  whole: boolean;
  tags?: Record<string, string>;
}

/** The short name and headings of the kth item of a file, from tags, file name or order. */
function placeItem(it: Nameable, k: number, fname: string, f: FileNames): void {
  const {file, noun, tags} = f;
  it.shelf = it.origin;
  if (tags?.title && noun === "Song") {
    it.short = f.count > 1 ? tags.title + " " + (k + 1) : tags.title;
    it.shelf = tags.game || "PSF rips";
    it.group = "";
  } else if (f.whole) {
    it.short = fname;
    it.group = dirName(file) || it.origin;
  } else {
    it.short = noun + " " + (k + 1);
    it.group = file || it.origin + " (outside the file system)";
    if (!file) it.short += " @" + hex(it.inner);
  }
}

function nameItem(it: Nameable, k: number, entries: Map<string, number>, f: FileNames): void {
  const {file, noun, tags} = f;
  const fname = file ? baseName(file) : it.origin;
  placeItem(it, k, fname, f);
  if (noun === "Bank" && it.entry && entries.get(it.entry) === 1) it.short = it.entry;
  if (it.part && !tags?.title) {
    it.short = it.part.name === it.part.set ? it.part.set : it.part.set + " · " + it.part.name;
    it.group = file || it.origin;
  }
  it.label = it.short === fname || tags?.title ? it.short : fname + " · " + it.short;
}

function nameAll(items: Nameable[], noun: string, tags?: Record<string, string>): void {
  const byFile = new Map<string, Nameable[]>();
  for (const it of items) byFile.set(it.file, [...(byFile.get(it.file) ?? []), it]);
  for (const [file, list] of byFile) {
    list.sort((a, b) => a.offset - b.offset);
    const entries = new Map<string, number>();
    for (const it of list) if (it.entry) entries.set(it.entry, (entries.get(it.entry) ?? 0) + 1);
    const whole =
      list.length === 1
      && file !== ""
      && (list[0].inner === 0 || /\.(mini)?psf(lib|\d)?$/i.test(file));
    const names = {file, noun, count: list.length, whole, tags};
    list.forEach((it, k) => nameItem(it, k, entries, names));
  }
}

const byNumber = new Intl.Collator(undefined, {numeric: true}).compare;

/** Puts songs that carry the game's own numbers (AKAO) in that order, within each file. */
function sortNumbered(songs: SongEntry[]): SongEntry[] {
  const files = new Map<string, SongEntry[]>();
  const numbered = songs.filter((s) => s.family === "akao" && s.part);
  for (const s of numbered) files.set(s.file, [...(files.get(s.file) ?? []), s]);
  for (const list of files.values()) list.sort((a, b) => byNumber(a.short, b.short));
  const moved = new Set(numbered);
  return songs.map((s) => (moved.has(s) ? files.get(s.file)!.shift()! : s));
}

/** Everything found so far, with each song paired to its most plausible bank. */
export class Library {
  songs: SongEntry[] = [];
  banks: BankEntry[] = [];
  vags: VagEntry[] = [];
  tracks: TrackEntry[] = [];
  sources: SourceEntry[] = [];
  loops = 2;
  fadeSec = 8;
  private nextId = 1;

  add(
    file: string,
    kind: string,
    r: ScanResult & {tracks?: FoundTrack[]; warning?: string},
    error?: string,
    tags?: Record<string, string>,
  ): void {
    const named = {label: "", short: "", group: "", shelf: ""};
    const allBanks: BankEntry[] = r.banks.map((b) => ({
      ...b,
      ...named,
      id: this.nextId++,
      bank: toBank(b),
      hash: bankHash(b),
      copies: [] as string[],
      role: roleOf(b.file, b.entry),
    }));
    const bm = mergeDuplicates(allBanks, (b) => b.hash);
    // A song that refers to a dropped bank refers to its identical twin instead.
    for (const [gone, keep] of bm.removed) keep.tag ??= gone.tag;
    const twin = new Map(
      [...bm.removed]
        .filter(([gone, keep]) => gone.tag !== undefined && keep.tag !== undefined)
        .map(([gone, keep]) => [gone.tag, keep.tag]),
    );
    const allSongs: SongEntry[] = r.seqs.map((s) => {
      const timeline = buildTimeline(s.seq, this.loops, this.fadeSec);
      const tag = s.tag !== undefined && twin.has(s.tag) ? twin.get(s.tag) : s.tag;
      return {
        ...s,
        tag,
        ...named,
        id: this.nextId++,
        timeline,
        bankId: -1,
        autoId: -1,
        manual: false,
        copies: [] as string[],
        role: roleOf(s.file, s.entry),
      };
    });
    const vags = r.vags.map((v) => ({...v, ...named, id: this.nextId++}));
    this.banks.push(...bm.kept);
    this.songs.push(...allSongs);
    this.pair();
    const hashOf = new Map(this.banks.map((b) => [b.id, b.hash]));
    const sm = mergeDuplicates(
      allSongs,
      (s) => seqHash(s.seq.events) + "|" + (hashOf.get(s.bankId) ?? "-"),
    );
    const added = new Set(allSongs);
    const before = this.songs.filter((s) => !added.has(s));
    for (const [gone, keep] of sm.removed) if (gone.uses) keep.uses?.push(...gone.uses);
    nameAll(sm.kept, "Song", tags);
    this.songs = [...before, ...sortNumbered(sm.kept)];
    nameAll(bm.kept, "Bank");
    nameAll(vags, "Sample");
    this.vags.push(...vags);
    const tracks = (r.tracks ?? []).map((t) => ({
      ...t,
      id: this.nextId++,
      short: t.name,
      label:
        (t.folder ? baseName(t.folder) : baseName(t.origin))
        + (t.part && t.part.bare !== "set" ? " · " + t.part.set.replace(/ — .*/, "") : "")
        + (t.part?.call && t.part.bare !== "call" ? " · " + t.part.call.replace(/ — .*/, "") : "")
        + (t.name === baseName(t.folder ?? "") ? "" : " · " + t.name),
      group: t.folder ?? "",
      shelf: t.origin,
    }));
    this.tracks.push(...tracks);
    this.sources.push({
      name: file,
      kind,
      error,
      warning: r.warning,
      tags,
      counts: [sm.kept.length, bm.kept.length, r.vags.length],
      tracks: tallyTracks(tracks),
    });
  }

  pair(): void {
    const picks = pairAll(this.songs, this.banks);
    this.songs.forEach((s, i) => {
      s.autoId = picks[i] >= 0 ? this.banks[picks[i]].id : -1;
      if (!s.manual) s.bankId = s.autoId;
    });
  }

  retime(loops: number, fadeSec: number): void {
    this.loops = loops;
    this.fadeSec = fadeSec;
    for (const s of this.songs) s.timeline = buildTimeline(s.seq, loops, fadeSec);
  }

  song(id: number): SongEntry | undefined {
    return this.songs.find((s) => s.id === id);
  }
  bank(id: number): BankEntry | undefined {
    return this.banks.find((b) => b.id === id);
  }
  vag(id: number): VagEntry | undefined {
    return this.vags.find((v) => v.id === id);
  }
  track(id: number): TrackEntry | undefined {
    return this.tracks.find((t) => t.id === id);
  }

  clear(): void {
    this.songs = [];
    this.banks = [];
    this.vags = [];
    this.tracks = [];
    this.sources = [];
  }
}
