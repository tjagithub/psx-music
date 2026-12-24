import type {SongEntry} from "../library/library";
import {ZipWriter} from "./zip";

export const fileSafe = (s: string) =>
  s
    .replaceAll(/[\\/:*?"<>|]+/g, "_")
    .replaceAll(/\s*·\s*/g, " - ")
    .trim();

/** Songs worth a track: they have a bank and are not a sound-effect set. */
export const albumSongs = (songs: SongEntry[], hasBank: (s: SongEntry) => boolean) =>
  songs.filter((s) => hasBank(s) && !s.part?.set.startsWith("Sound effects"));

/** Folder or zip name: the disc or game the songs share, plus the filter that picked them. */
export function albumName(songs: SongEntry[], filter: string): string {
  const shelves = new Set(songs.map((s) => s.shelf));
  const base =
    shelves.size === 1
      ? [...shelves][0].replace(/\.(bin|img|iso|cue|psf\w*|zip)$/i, "")
      : "PSX Music";
  return fileSafe(filter.trim() ? base + " - " + filter.trim() : base) || "PSX Music";
}

export const trackFile = (i: number, count: number, title: string) =>
  String(i + 1).padStart(Math.max(2, String(count).length), "0") + " " + fileSafe(title) + ".wav";

export function playlist(
  album: string,
  tracks: {file: string; title: string; sec: number}[],
): Uint8Array {
  const lines = [
    "#EXTM3U",
    "#PLAYLIST:" + album,
    ...tracks.flatMap((t) => ["#EXTINF:" + Math.round(t.sec) + "," + t.title, t.file]),
  ];
  return new TextEncoder().encode(lines.join("\n") + "\n");
}

export interface AlbumSink {
  /** Where the files went, for the status line. */
  where: string;
  /** Saves track i; skip(i) reports a track that failed or was cancelled. */
  write(i: number, name: string, data: Uint8Array): Promise<void>;
  skip(i: number): void;
  /** Ends the export; the playlist lists the tracks saved. */
  close(playlist: Uint8Array): Promise<void>;
}

interface DirHandle {
  name: string;
  getDirectoryHandle(name: string, o: {create: boolean}): Promise<DirHandle>;
  getFileHandle(
    name: string,
    o: {create: boolean},
  ): Promise<{
    createWritable(): Promise<{write(d: BlobPart): Promise<void>; close(): Promise<void>}>;
  }>;
}
type DirPicker = (o: {id?: string; mode: "readwrite"}) => Promise<DirHandle>;
export const pickDir = (globalThis as {showDirectoryPicker?: DirPicker}).showDirectoryPicker;

/**
 * Writes each file into a new folder inside one the user picks (Chrome, Edge): no size limit,
 * little memory. Resolves the picker's error instead when no folder is granted (AbortError: closed,
 * or a folder Chrome refuses).
 */
export async function folderSink(album: string): Promise<AlbumSink | Error> {
  let root: DirHandle;
  try {
    root = await pickDir!.call(globalThis, {id: "psx-album", mode: "readwrite"});
  } catch (e) {
    return e instanceof Error ? e : new Error(String(e));
  }
  const dir = await root.getDirectoryHandle(album, {create: true});
  const put = async (name: string, data: Uint8Array) => {
    const w = await (await dir.getFileHandle(name, {create: true})).createWritable();
    await w.write(data as BlobPart);
    await w.close();
  };
  return {
    where: root.name + "/" + album,
    write: (_, name, data) => put(name, data),
    skip() {},
    close: (playlist) => put(album + ".m3u8", playlist),
  };
}

/** 2 GiB: half the zip limit, so a plan made from expected lengths never overflows. */
export const PART_TARGET = 2 ** 31;

/**
 * Splits tracks, in order, into parts whose expected bytes stay under target: the part index of
 * each track.
 */
export function planParts(bytes: number[], target = PART_TARGET): number[] {
  let p = 0;
  let size = 0;
  return bytes.map((b) => {
    if (size && size + b > target) {
      p++;
      size = 0;
    }
    size += b + 200;
    return p;
  });
}

export interface ZipPart {
  name: string;
  tracks: number[];
}

/**
 * Zips planned before rendering. A part is handed to onReady once all its tracks are saved or
 * skipped (or at close, when cancelled); the first part also gets the playlist.
 */
export class ZipParts implements AlbumSink {
  readonly parts: ZipPart[];
  private zips: ZipWriter[];
  private left: number[];
  private ready: boolean[];

  constructor(
    private album: string,
    private partOf: number[],
    private playlist: () => Uint8Array,
    private onReady: (p: number, blob: Blob | null) => void,
  ) {
    const n = Math.max(0, ...partOf) + 1;
    this.parts = Array.from({length: n}, (_, p) => ({
      name: album + (n === 1 ? "" : ` (part ${p + 1} of ${n})`) + ".zip",
      tracks: partOf.flatMap((q, i) => (q === p ? [i] : [])),
    }));
    this.zips = this.parts.map(() => new ZipWriter());
    this.left = this.parts.map((x) => x.tracks.length);
    this.ready = this.parts.map(() => false);
  }

  get where(): string {
    return this.parts.length === 1
      ? this.parts[0].name
      : this.album + " (" + this.parts.length + " parts).zip";
  }

  async write(i: number, name: string, data: Uint8Array): Promise<void> {
    this.zips[this.partOf[i]].add(name, data);
    this.skip(i);
  }

  skip(i: number): void {
    const p = this.partOf[i];
    if (--this.left[p] === 0) this.finish(p);
  }

  async close(): Promise<void> {
    this.parts.forEach((_, p) => this.finish(p));
  }

  private finish(p: number): void {
    if (this.ready[p]) return;
    this.ready[p] = true;
    const z = this.zips[p];
    if (z.count && p === 0) z.add(this.album + ".m3u8", this.playlist());
    this.onReady(p, z.count ? z.blob() : null);
  }
}
