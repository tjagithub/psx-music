// Silent Hill 2's streams: "Svag" headers with SPU-ADPCM after the banks of SOUND.DAT.
// Layout: docs/konami-sh2.md.
import {u32} from "@psx/disc/bytes";
import type {IsoFile} from "@psx/disc/iso9660";
import {type FoundTrack, soundOf} from "./cdda";
import type {Source} from "./sources";

const SECTOR = 2048;
const SVAG = 0x67617653;
const IECS = 0x53434549;
const CHUNK = 1 << 20;
const SOUND = /(^|\/)SOUND\.DAT(;1)?$/i;

interface Image {
  blob: File;
  chd: boolean;
  src: Source;
}

export interface StreamSet {
  tracks: FoundTrack[];
  /** The part of the file that holds them. */
  hole: IsoFile;
}

/** The first sector of the file that starts a stream; they follow the banks. */
async function firstStream(src: Source, f: IsoFile): Promise<number> {
  for (let at = 0; at < f.size; at += CHUNK) {
    // optilint-disable-next-line await-in-loop -- the banks take a tenth of the file, so it stops early
    const d = await src.read(f.lba * SECTOR + at, Math.min(CHUNK, f.size - at));
    if (at === 0 && u32(d, 0) !== IECS) return -1;
    for (let p = 0; p + 16 <= d.length; p += SECTOR) if (u32(d, p) === SVAG) return at + p;
  }
  return -1;
}

/** The stream whose header h is at a sector of the file f, or null if there is none. */
function streamAt(image: Image, f: IsoFile, h: Uint8Array, sector: number, id: number) {
  const [magic, bytes, rate, channels, turn] = [0, 4, 8, 12, 16].map((o) => u32(h, o));
  const sectors = Math.ceil(bytes / SECTOR);
  const known = magic === SVAG && bytes > 0 && rate > 0 && channels === 2 && turn >= 16;
  if (!known || (sector + 1 + sectors) * SECTOR > f.size + SECTOR) return null;
  const from = f.lba + sector + 1;
  const track: FoundTrack = {
    origin: image.blob.name,
    name: "Stream " + id,
    number: id,
    sectors,
    blob: image.blob,
    at: 0,
    chd: image.chd,
    rate,
    duration: ((bytes / channels / 16) * 28) / rate,
    folder: f.path,
    exst: {
      id,
      from,
      sectors,
      channels,
      turn,
      bytes,
      mix: [
        [1, 0],
        [0, 1],
      ],
    },
    noun: "stream",
    badge: "ADPCM",
    facts: ["SPU-ADPCM stream", soundOf(rate, channels), f.path, "stream " + id],
    span: {
      path: f.path,
      from,
      to: from + sectors,
      file: {lba: f.lba, sectors: Math.ceil(f.size / SECTOR)},
    },
  };
  return track;
}

/** The streams of a disc's SOUND.DAT in disc order; the game's files give them no names. */
export async function findSvag(image: Image, files: IsoFile[]): Promise<StreamSet | null> {
  const f = files.find((x) => SOUND.test(x.path));
  const first = f ? await firstStream(image.src, f) : -1;
  if (!f || first < 0) return null;
  const tracks: FoundTrack[] = [];
  let at = first;
  while (at < f.size) {
    // optilint-disable-next-line await-in-loop -- each header says where the next one is
    const h = await image.src.read(f.lba * SECTOR + at, 32);
    const t = h.length < 32 ? null : streamAt(image, f, h, at / SECTOR, tracks.length + 1);
    if (!t) break;
    tracks.push(t);
    at += (1 + t.sectors) * SECTOR;
  }
  const lba = f.lba + first / SECTOR;
  return tracks.length > 0 ? {tracks, hole: {...f, lba, size: at - first}} : null;
}
