import type {
  BankEntry,
  Library,
  SongEntry,
  SourceEntry,
  TrackEntry,
  VagEntry,
} from "../library/library";
import {stageGroups, stageOrder} from "./stage-groups";

/**
 * Songs shorter than this are hidden unless asked for: sound effects, jingles, pieces a game
 * strings together.
 */
export const SHORT_SEC = 10;

export type Leaf =
  | {kind: "song"; e: SongEntry}
  | {kind: "track"; e: TrackEntry}
  | {kind: "bank"; e: BankEntry}
  | {kind: "vag"; e: VagEntry};
/** The items of one container file, in scan order. */
export interface FileNode {
  path: string;
  title: string;
  leaves: Leaf[];
}
/** A top-level folder of a disc ('' = its root). On a demo disc this is roughly one game. */
export interface DirNode {
  name: string;
  files: FileNode[];
  songs: number;
  streams: number;
}
export interface DiscNode {
  name: string;
  sources: SourceEntry[];
  root: DirNode;
  dirs: DirNode[];
  cd: TrackEntry[];
  banks: FileNode[];
  vags: FileNode[];
  /** Sound effects played like songs, kept out of the song folders. */
  effects: FileNode[];
}
export type LibraryLike = Pick<Library, "songs" | "tracks" | "banks" | "vags" | "sources">;
export interface TreeOpts {
  match: (e: SongEntry | TrackEntry | BankEntry | VagEntry) => boolean;
  showShort: boolean;
  /** A filter is typed: discs with nothing that matches are left out. */
  filtering: boolean;
}

const OUTSIDE = "Outside the file system";
const topDir = (p: string): string => (p.includes("/") ? p.slice(0, p.indexOf("/")) : "");
const newDir = (name: string): DirNode => ({
  name,
  files: [],
  songs: 0,
  streams: 0,
});

/**
 * The heading a source's items go under: its disc, its PSF game, or one heading for all loose
 * files.
 */
export function shelfOf(s: SourceEntry): string {
  if (s.kind.startsWith("PSF")) return s.tags?.game || "PSF rips";
  return /(^| )file$/.test(s.kind) ? "Loose files" : s.name;
}

export const leafCount = (d: DiscNode): number =>
  [d.root, ...d.dirs, {files: d.banks}, {files: d.vags}, {files: d.effects}].reduce(
    (n, x) => n + x.files.reduce((m, f) => m + f.leaves.length, 0),
    0,
  ) + d.cd.length;

/** The songs in sidebar order. */
export const songsIn = (discs: DiscNode[]): SongEntry[] =>
  discs.flatMap((d) =>
    [d.root, ...d.dirs].flatMap((x) =>
      x.files.flatMap((f) => f.leaves.flatMap((l) => (l.kind === "song" ? [l.e] : []))),
    ),
  );

/** A song entry that is a sound effect, such as MGS's .se tracks. */
export const isEffect = (s: SongEntry): boolean => /effect$/i.test(s.format);

/** The sound effects in sidebar order. */
export const effectsIn = (discs: DiscNode[]): SongEntry[] =>
  discs.flatMap((d) =>
    d.effects.flatMap((f) => {
      const songs = f.leaves.flatMap((l) => (l.kind === "song" ? [l.e] : []));
      const staged = songs.filter((s) => s.uses);
      // a shared effect is listed under every stage group that shows it, as the sidebar does
      const rows = stageGroups(staged).flatMap((g) => g.rows.map((r) => r.song));
      return [...rows, ...songs.filter((s) => !s.uses)];
    }),
  );

type FileIn = (key: string, list: FileNode[], path: string, title: string) => FileNode;
/** Finds or appends the node of a path in one list, told apart by key. */
function fileFinder(): FileIn {
  const files = new Map<string, FileNode>();
  return (key, list, path, title) => {
    let f = files.get(key + "\n" + path);
    if (!f) {
      files.set(key + "\n" + path, (f = {path, title, leaves: []}));
      list.push(f);
    }
    return f;
  };
}

/** Puts a leaf in its top folder and file, and returns the folder. */
function placeLeaf(fileIn: FileIn, d: DiscNode, path: string, leaf: Leaf): DirNode {
  const name = topDir(path);
  let dir = name ? d.dirs.find((x) => x.name === name) : d.root;
  if (!dir) d.dirs.push((dir = newDir(name)));
  fileIn(
    d.name + "\n" + name,
    dir.files,
    path,
    path ? path.slice(name ? name.length + 1 : 0) : OUTSIDE,
  ).leaves.push(leaf);
  return dir;
}

/** Makes a disc per source heading and returns the lookup for an item's disc. */
function shelveSources(sources: SourceEntry[], discs: Map<string, DiscNode>) {
  const disc = (name: string): DiscNode => {
    let d = discs.get(name);
    if (!d)
      discs.set(
        name,
        (d = {
          name,
          sources: [],
          root: newDir(""),
          dirs: [],
          cd: [],
          banks: [],
          vags: [],
          effects: [],
        }),
      );
    return d;
  };
  const shelves = new Map<string, string>();
  for (const s of sources) {
    shelves.set(s.name, shelfOf(s));
    disc(shelfOf(s)).sources.push(s);
  }
  return (e: {origin: string; shelf: string}): DiscNode => disc(shelves.get(e.origin) ?? e.shelf);
}

type Shelf = ReturnType<typeof shelveSources>;
type Place = (d: DiscNode, path: string, leaf: Leaf) => DirNode;

/** Places the matching songs and returns how many of them are short. Effects go to their own list. */
function placeSongs(songs: SongEntry[], o: TreeOpts, shelf: Shelf, fileIn: FileIn, place: Place) {
  let short = 0;
  for (const s of songs) {
    if (!o.match(s)) continue;
    if (isEffect(s)) {
      const d = shelf(s);
      fileIn(d.name + "\n:effects", d.effects, s.file, s.file || OUTSIDE).leaves.push({
        kind: "song",
        e: s,
      });
      continue;
    }
    if (s.timeline.duration < SHORT_SEC && (++short, !o.showShort)) continue;
    place(shelf(s), s.uses?.[0].list ?? s.file, {kind: "song", e: s}).songs++;
  }
  return short;
}

/** XA streams and voice clips go in folders; CD tracks in their disc's list. */
function placeTracks(tracks: TrackEntry[], o: TreeOpts, shelf: Shelf, place: Place): void {
  for (const t of tracks) {
    if (!o.match(t)) continue;
    if (t.xa || t.vox) place(shelf(t), t.folder ?? "", {kind: "track", e: t}).streams++;
    else shelf(t).cd.push(t);
  }
}

/** A file whose songs name their stages lists them stage by stage. */
function byStages(f: FileNode): void {
  const songs = f.leaves.flatMap((l) => (l.kind === "song" && l.e.uses ? [l.e] : []));
  if (songs.length)
    f.leaves = [
      ...stageOrder(songs).map((e): Leaf => ({kind: "song", e})),
      ...f.leaves.filter((l) => l.kind !== "song" || !l.e.uses),
    ];
}

/** Builds the sidebar: disc → top folder → file, with CD audio, banks and samples kept apart. */
export function buildTree(lib: LibraryLike, o: TreeOpts): {discs: DiscNode[]; short: number} {
  const discs = new Map<string, DiscNode>();
  const shelf = shelveSources(lib.sources, discs);
  const fileIn = fileFinder();
  const place = (d: DiscNode, path: string, leaf: Leaf) => placeLeaf(fileIn, d, path, leaf);
  const short = placeSongs(lib.songs, o, shelf, fileIn, place);
  placeTracks(lib.tracks, o, shelf, place);
  const side = (list: "banks" | "vags", e: BankEntry | VagEntry, leaf: Leaf) => {
    const d = shelf(e);
    fileIn(d.name + "\n:" + list, d[list], e.file, e.file || OUTSIDE).leaves.push(leaf);
  };
  for (const b of lib.banks) if (o.match(b)) side("banks", b, {kind: "bank", e: b});
  for (const v of lib.vags) if (o.match(v)) side("vags", v, {kind: "vag", e: v});
  for (const d of discs.values()) {
    for (const x of [d.root, ...d.dirs]) x.files.forEach(byStages);
    d.effects.forEach(byStages);
  }
  const keep = (d: DiscNode) => leafCount(d) > 0 || (!o.filtering && d.sources.length > 0);
  return {discs: [...discs.values()].filter(keep), short};
}
