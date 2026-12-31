// Sony's .ADS streams: an SShd header, then PCM or SPU-ADPCM. Layout: docs/kings-field-4.md.
import {u32} from "@psx/disc/bytes";
import type {IsoFile} from "@psx/disc/iso9660";
import {type FoundTrack, soundOf} from "./cdda";
import type {Source} from "./sources";
import type {StreamSet} from "./svag-scan";

const SECTOR = 2048;
const SSHD = 0x64685353;
const SSBD = 0x64625353;
const PCM = 1;
const ADPCM = 0x10;
/** Where the audio starts in the file. */
const HEADER = 0x28;

interface Image {
  blob: File;
  chd: boolean;
  src: Source;
}

/** The stream that is the whole file f, whose header is h; null if it is not one. */
function trackOf(image: Image, f: IsoFile, h: Uint8Array): FoundTrack | null {
  if (h.length < HEADER || u32(h, 0) !== SSHD || u32(h, 0x20) !== SSBD) return null;
  const [coding, rate, channels, turn] = [8, 12, 16, 20].map((o) => u32(h, o));
  const bytes = Math.min(u32(h, 0x24), f.size - HEADER);
  const pcm = coding === PCM;
  if ((!pcm && coding !== ADPCM) || !rate || !turn || turn % 16 || bytes <= 0) return null;
  if (channels !== 1 && channels !== 2) return null;
  const perChannel = bytes / channels;
  const sectors = Math.ceil(f.size / SECTOR);
  const mix: [number[], number[]] =
    channels === 1
      ? [[1], [1]]
      : [
          [1, 0],
          [0, 1],
        ];
  return {
    origin: image.blob.name,
    name: f.path.replace(/^.*\//, "").replace(/\.ADS(;1)?$/i, ""),
    number: 0,
    sectors,
    blob: image.blob,
    at: 0,
    chd: image.chd,
    rate,
    duration: (pcm ? perChannel / 2 : (perChannel / 16) * 28) / rate,
    folder: f.path,
    exst: {id: 0, from: f.lba, sectors, channels, turn, bytes, skip: HEADER, pcm, mix},
    noun: "stream",
    badge: pcm ? "PCM" : "ADPCM",
    facts: [pcm ? "PCM stream" : "SPU-ADPCM stream", soundOf(rate, channels), f.path],
    span: {path: f.path, from: f.lba, to: f.lba + sectors, file: {lba: f.lba, sectors}},
  };
}

/** The .ADS files of a disc, each a stream. */
export async function findAds(image: Image, files: IsoFile[]): Promise<StreamSet[]> {
  const ads = files.filter((f) => /\.ADS(;1)?$/i.test(f.path) && f.size > HEADER);
  const heads = await Promise.all(ads.map((f) => image.src.read(f.lba * SECTOR, HEADER)));
  return ads
    .map((f, i) => ({hole: f, track: trackOf(image, f, heads[i])}))
    .flatMap(({hole, track}) => (track ? [{tracks: [track], hole}] : []))
    .map((s, i) => ({...s, tracks: s.tracks.map((t) => ({...t, number: i + 1}))}));
}
