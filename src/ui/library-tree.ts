import type {
  BankEntry,
  Library,
  SongEntry,
  SourceEntry,
  TrackEntry,
  VagEntry,
} from "../library/library";

/** Songs shorter than this are hidden unless asked for: sound effects, jingles, pieces a game strings together. */
export const SHORT_SEC = 10;

export type Leaf =
  | { kind: "song"; e: SongEntry }
  | { kind: "track"; e: TrackEntry }
  | { kind: "bank"; e: BankEntry }
  | { kind: "vag"; e: VagEntry };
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
  /** The bank most of its songs use (-1: none shared by two), so rows only name the others. */
  common: number;
}
export interface DiscNode {
  name: string;
  sources: SourceEntry[];
  root: DirNode;
  dirs: DirNode[];
  cd: TrackEntry[];
  banks: FileNode[];
  vags: FileNode[];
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
const newDir = (name: string): DirNode => ({ name, files: [], songs: 0, streams: 0, common: -1 });

/** The heading a source's items go under: its disc, its PSF game, or one heading for all loose files. */
export function shelfOf(s: SourceEntry): string {
  if (s.kind.startsWith("PSF")) return s.tags?.game || "PSF rips";
  return /(^| )file$/.test(s.kind) ? "Loose files" : s.name;
}

/** The bank most of these songs use, if at least two share it, else `fallback`. */
export function commonBank(leaves: Leaf[], fallback = -1): number {
  const n = new Map<number, number>();
  for (const l of leaves)
    if (l.kind === "song" && l.e.bankId >= 0) n.set(l.e.bankId, (n.get(l.e.bankId) ?? 0) + 1);
  let best = fallback;
  let most = 1;
  for (const [id, c] of n) if (c > most) [best, most] = [id, c];
  return best;
}

export const leafCount = (d: DiscNode): number =>
  [d.root, ...d.dirs, { files: d.banks }, { files: d.vags }].reduce(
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

/** Builds the sidebar: disc → top folder → file, with CD audio, banks and samples kept apart. */
export function buildTree(lib: LibraryLike, o: TreeOpts): { discs: DiscNode[]; short: number } {
  const discs = new Map<string, DiscNode>();
  const disc = (name: string): DiscNode => {
    let d = discs.get(name);
    if (!d)
      discs.set(
        name,
        (d = { name, sources: [], root: newDir(""), dirs: [], cd: [], banks: [], vags: [] }),
      );
    return d;
  };
  const shelves = new Map<string, string>();
  for (const s of lib.sources) {
    shelves.set(s.name, shelfOf(s));
    disc(shelfOf(s)).sources.push(s);
  }
  const shelf = (e: { origin: string; shelf: string }): DiscNode =>
    disc(shelves.get(e.origin) ?? e.shelf);
  const files = new Map<string, FileNode>();
  const fileIn = (key: string, list: FileNode[], path: string, title: string): FileNode => {
    let f = files.get(key + "\n" + path);
    if (!f) {
      files.set(key + "\n" + path, (f = { path, title, leaves: [] }));
      list.push(f);
    }
    return f;
  };
  const place = (d: DiscNode, path: string, leaf: Leaf): DirNode => {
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
  };
  let short = 0;
  for (const s of lib.songs) {
    if (!o.match(s)) continue;
    if (s.timeline.duration < SHORT_SEC && (++short, !o.showShort)) continue;
    place(shelf(s), s.file, { kind: "song", e: s }).songs++;
  }
  for (const t of lib.tracks) {
    if (!o.match(t)) continue;
    if (t.xa) place(shelf(t), t.folder ?? "", { kind: "track", e: t }).streams++;
    else shelf(t).cd.push(t);
  }
  const side = (list: "banks" | "vags", e: BankEntry | VagEntry, leaf: Leaf) => {
    const d = shelf(e);
    fileIn(d.name + "\n:" + list, d[list], e.file, e.file || OUTSIDE).leaves.push(leaf);
  };
  for (const b of lib.banks) if (o.match(b)) side("banks", b, { kind: "bank", e: b });
  for (const v of lib.vags) if (o.match(v)) side("vags", v, { kind: "vag", e: v });
  for (const d of discs.values())
    for (const x of [d.root, ...d.dirs]) x.common = commonBank(x.files.flatMap((f) => f.leaves));
  const keep = (d: DiscNode) => leafCount(d) > 0 || (!o.filtering && d.sources.length > 0);
  return { discs: [...discs.values()].filter(keep), short };
}
