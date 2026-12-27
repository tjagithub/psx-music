import type {Sequence} from "@psx/formats/seq";
import type {Program} from "@psx/formats/vab";

export interface Found {
  /** Where it was found: "path@0x…" (shown as a tooltip; the library builds display labels). */
  name: string;
  origin: string;
  offset: number;
  /** Container file inside the origin (ISO path, PSF or loose file name); '' when unknown. */
  file: string;
  inner: number;
  format: string;
  /** Songs only pair with banks of the same family (sony, fft…). */
  family: string;
  /** Name of the archive entry it sits in, when the container has a name table. */
  entry?: string;
}
export interface FoundBank extends Found {
  programs: (Program | null)[];
  vagOffsets: number[];
  vagSizes: number[];
  mvol: number;
  vb: Uint8Array;
  vbFrom: string;
  /** How well the sample table matches the VB data (1 = every sample ends on an end flag). */
  fit: number;
  /** Driver bank number that sequences refer to. */
  tag?: number;
  lfo?: Uint8Array[];
  /** Notes the game's effects play, per program, for banks whose songs are not decoded. */
  keys?: Map<number, number[]>;
}
export interface FoundSeq extends Found {
  seq: Sequence;
  title?: string;
  tag?: number;
  /** One song of a set: the set's heading ("Song 16", "Sound effects 37") and its own name. */
  part?: {set: string; name: string};
  /** Every stage that has this song, and which of the stage's songs it is there. */
  uses?: SongUse[];
}
export interface SongUse {
  stage: string;
  slot: number;
  /** What the game calls it there; else it is known by its number. */
  name?: string;
  /** The part of the game the stage is in, such as the Tanker. */
  part?: string;
  /** Where in the game the stage is, such as its engine room. */
  place?: string;
  /** The `stage` of songs that this one's stage shares with others, such as its alert music. */
  with?: string;
  /** The one list these stages make, when they are separate files; else they share the song's file. */
  list?: string;
}
export interface FoundVag extends Found {
  rate: number;
  data: Uint8Array;
}
export interface ScanResult {
  banks: FoundBank[];
  seqs: FoundSeq[];
  vags: FoundVag[];
  /** The finders this came from, with the version of each. */
  parsers?: Record<string, number>;
  /** Damage or an error that the scan went on past, without the music it hit. */
  warning?: string;
}

export interface Place {
  name: string;
  file: string;
  inner: number;
  /** Set when the hit is at the start of a file whose size is given. */
  fileSize?: number;
  key?: string;
  entry?: string;
}

export interface ScanCtx {
  origin: string;
  place(offset: number): Place;
  /** Finds a separately stored VB body for a header-only VH file. */
  findVb?(place: Place, bodySize: number): Promise<{data: Uint8Array; name: string} | null>;
  /** Other files in the same directory, as offsets into the source. */
  siblings?(place: Place): {path: string; offset: number; size: number}[];
  /** Every file of a disc, as offsets into the source. */
  files?(): {path: string; offset: number; size: number}[];
  /** Other dropped files whose names match, when the source is a loose file. */
  loose?(name: RegExp): Promise<{path: string; data: Uint8Array}[]>;
  onProgress?(frac: number): void;
  signal?: AbortSignal;
}
