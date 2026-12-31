import {Chd} from "./chd";
import {FRAME, SECTOR} from "./chd-codecs";

export {SECTOR};
/** Red Book audio: 588 stereo 16-bit frames per sector, 75 sectors a second. */
export const CD_RATE = 44100;
export const SECTORS_PER_SEC = 75;

export interface FoundTrack {
  /** The disc the track belongs to (the image holding track 1). */
  origin: string;
  name: string;
  number: number;
  sectors: number;
  blob: Blob;
  /** Raw images: byte offset of the first sector. CHD: its first frame. */
  at: number;
  chd: boolean;
  rate: number;
  duration: number;
  /** Split by silence because no cue sheet came with the image. */
  guessed?: boolean;
  /** File it is listed under (none = the disc). */
  folder?: string;
  xa?: XaStream;
  /** Metal Gear Solid voice or cutscene clip (chunked SPU-ADPCM). */
  vox?: VoxStream;
  /** Stream of a PS2 game's music, ambience or voice. */
  exst?: ExstStream;
  // What the app shows of a stream. A field is absent when the stream has no such data.
  /** What one is called, as in "3 voice clips"; absent for a CD track. */
  noun?: string;
  /** Short tag for its row. */
  badge?: string;
  /** What it is, how it sounds and where it is, for the player's line and the tooltip. */
  facts?: string[];
  role?: "voice";
  /** Its place in its file; absent when its sectors are mixed with other streams'. */
  span?: Span;
  /** Codec call it belongs to and its own name; subtitle: every line it speaks. */
  /** Bare: a catch-all set or call whose name a label leaves out. */
  part?: {set: string; name: string; call?: string; bare?: "set" | "call"};
  subtitle?: string;
  /** Its subtitle lines with start and length in seconds. */
  cues?: {at: number; dur: number; text: string}[];
  /** The clip's second subtitle track (English on Integral), same shape. */
  cuesAlt?: {at: number; dur: number; text: string}[];
  /** Its lines in each language it has, when there is a choice; cues is then the English. */
  langs?: Partial<Record<string, {at: number; dur: number; text: string}[]>>;
  /** Its lines are in order but have no times. */
  untimed?: boolean;
  /** Length guessed from the start of the file; the decode gives the real one. */
  estimated?: boolean;
}

/** A run of sectors in a file, end exclusive. */
export interface Span {
  path: string;
  from: number;
  to: number;
  /** Where its file starts on the disc and how long it is, in sectors. */
  file?: {lba: number; sectors: number};
}

/**
 * One XA-ADPCM stream: the sectors of a file with this subheader file number and channel, up to an
 * end-of-file flag.
 */
export interface XaStream {
  path: string;
  fileNo: number;
  channel: number;
  /** Sector range in the file system's numbering, end exclusive. */
  from: number;
  to: number;
  coding: number;
}

/** A clip of a Metal Gear Solid chunk stream file, sectors end exclusive. */
export interface VoxStream extends Span {
  channels: number;
  /** Metal Gear Solid 2 chunks, in a loose file of 2048-byte sectors. */
  mgs2?: boolean;
  /** Its audio is Metal Gear Solid 2's 8-bit DPCM, not SPU-ADPCM. */
  dpcm?: boolean;
}

/** A clip's audio as stored; ADPCM stereo parts hold the left half, then the right. */
export interface VoxAudio {
  channels: number;
  parts: Uint8Array[];
  dpcm?: boolean;
}

/** The stream a track plays, as sectors of the disc. */
export interface ExstStream {
  /** Its number in the game's table. */
  id: number;
  from: number;
  sectors: number;
  channels: number;
  loop?: number;
  mix: [number[], number[]];
  /** Bytes of one channel before the next one's; absent when each sector holds all channels. */
  turn?: number;
  /** Its length when it ends inside a sector. */
  bytes?: number;
  /** Bytes before its audio in its first sector. */
  skip?: number;
  /** 16-bit samples instead of SPU-ADPCM. */
  pcm?: boolean;
}

/** Whether a track is Red Book audio, not a stream in a file. */
export const isCd = (t: Pick<FoundTrack, "xa" | "vox" | "exst">): boolean =>
  !t.xa && !t.vox && !t.exst;

/** A stream's rate and channels in words. */
export const soundOf = (rate: number, channels: number): string =>
  rate / 1000 + " kHz " + (["", "mono", "stereo"][channels] ?? channels + " channels");

/** What the app shows of a Metal Gear Solid clip. */
export const voiceFacets = (
  vox: VoxStream,
  rate: number,
): Pick<FoundTrack, "noun" | "badge" | "facts" | "role" | "span"> => ({
  noun: "voice clip",
  badge: "VOX",
  facts: ["MGS voice", soundOf(rate, vox.channels), vox.path],
  role: "voice",
  span: vox,
});

/** Duration in seconds of Red Book sectors. */
export const cddaSeconds = (sectors: number): number => sectors / SECTORS_PER_SEC;

export interface CueTrack {
  file: string;
  number: number;
  type: string;
  index0?: number;
  index1: number;
}

const msf = (s: string): number => {
  const [m, sec, f] = s.split(":").map(Number);
  return (m * 60 + sec) * SECTORS_PER_SEC + f;
};

export function parseCue(text: string): CueTrack[] {
  const out: CueTrack[] = [];
  let file = "";
  for (const line of text.split(/\r?\n/)) {
    const w = line.trim();
    const f = /^FILE\s+(?:"([^"]+)"|(\S+))/i.exec(w);
    const t = /^TRACK\s+(\d+)\s+(\S+)/i.exec(w);
    const ix = /^INDEX\s+(\d+)\s+(\d+:\d+:\d+)/i.exec(w);
    const cur = out.at(-1);
    if (f) file = f[1] ?? f[2];
    else if (t) out.push({file, number: Number(t[1]), type: t[2].toUpperCase(), index1: -1});
    else if (ix && cur?.file === file) {
      if (ix[1] === "00") cur.index0 = msf(ix[2]);
      else if (ix[1] === "01") cur.index1 = msf(ix[2]);
    }
  }
  return out.filter((t) => t.index1 >= 0);
}

const sectorBytes = (type: string): number =>
  type === "AUDIO" ? SECTOR : Number(type.split("/")[1]) || SECTOR;
const baseName = (p: string): string => p.replace(/^.*[\\/]/, "").toLowerCase();
const pathOf = (f: File): string =>
  (f as File & {webkitRelativePath?: string}).webkitRelativePath || f.name;

/** The audio tracks a cue sheet describes, resolved against the dropped files. */
export function cueTracks(
  text: string,
  cue: File,
  files: File[],
): {tracks: FoundTrack[]; origin?: File; audioOnly: File[]} {
  const all = parseCue(text);
  const dir = pathOf(cue).replace(/[^/]*$/, "");
  const find = (name: string) => {
    const hits = files.filter((f) => baseName(f.name) === baseName(name));
    return hits.find((f) => pathOf(f).startsWith(dir)) ?? hits[0];
  };
  const tracks: FoundTrack[] = [];
  const audioOnly: File[] = [];
  const origin = all[0] && find(all[0].file);
  for (const name of new Set(all.map((t) => t.file))) {
    const blob = find(name);
    const list = all.filter((t) => t.file === name);
    if (!blob) continue;
    if (list.every((t) => t.type === "AUDIO")) audioOnly.push(blob);
    let base = 0;
    list.forEach((t, i) => {
      const start = t.index0 ?? t.index1;
      const next = list[i + 1];
      const end = next
        ? (next.index0 ?? next.index1)
        : start + Math.floor((blob.size - base) / sectorBytes(t.type));
      if (t.type === "AUDIO" && end > t.index1) {
        const at = base + (t.index1 - start) * SECTOR;
        const sectors = end - t.index1;
        tracks.push({
          origin: (origin ?? cue).name,
          name: "Track " + String(t.number).padStart(2, "0"),
          number: t.number,
          sectors,
          blob,
          at,
          chd: false,
          rate: CD_RATE,
          duration: cddaSeconds(sectors),
        });
      }
      if (next) base += ((next.index0 ?? next.index1) - start) * sectorBytes(t.type);
    });
  }
  return {tracks, origin, audioOnly};
}

export function chdTracks(chd: Chd, blob: Blob, origin: string): FoundTrack[] {
  return chd.tracks.flatMap((t, i) =>
    t.type === "AUDIO"
      ? [
          {
            origin,
            name: "Track " + String(i + 1).padStart(2, "0"),
            number: i + 1,
            sectors: t.frames,
            blob,
            at: t.start,
            chd: true,
            rate: CD_RATE,
            duration: cddaSeconds(t.frames),
          },
        ]
      : [],
  );
}

let open: {key: string; chd: Promise<Chd>} | null = null;
const keyOf = (b: Blob): string =>
  (b instanceof File ? b.name + "|" + b.lastModified : "") + "|" + b.size;

/** The CHD in this blob, kept open between reads of the same image. */
export function openChd(b: Blob): Promise<Chd> {
  if (open?.key !== keyOf(b)) open = {key: keyOf(b), chd: Chd.open(b)};
  return open.chd;
}

/** The track's sectors as 16-bit little-endian stereo PCM (CHD stores audio big-endian). */
export async function readPcm(t: FoundTrack): Promise<Uint8Array> {
  if (!t.chd)
    return new Uint8Array(await t.blob.slice(t.at, t.at + t.sectors * SECTOR).arrayBuffer());
  const chd = await openChd(t.blob);
  const per = chd.hunkBytes / FRAME;
  const out = new Uint8Array(t.sectors * SECTOR);
  const CHUNK = 256;
  for (let h0 = Math.floor(t.at / per); h0 * per < t.at + t.sectors; h0 += CHUNK) {
    const h1 = Math.min(Math.floor((t.at + t.sectors - 1) / per), h0 + CHUNK - 1);
    // optilint-disable-next-line await-in-loop -- one chunk at a time keeps memory bounded
    const hunks = await Promise.all(chd.range(h0, h1));
    for (let f = Math.max(t.at, h0 * per); f < Math.min(t.at + t.sectors, (h1 + 1) * per); f++) {
      const src = hunks[Math.floor(f / per) - h0];
      const r = (f % per) * FRAME;
      const o = (f - t.at) * SECTOR;
      for (let i = 0; i < SECTOR; i += 2) {
        out[o + i] = src[r + i + 1];
        out[o + i + 1] = src[r + i];
      }
    }
  }
  return out;
}
