import type {IsoFile} from "@psx/disc/iso9660";
import {u32} from "@psx/disc/bytes";
import {
  type ExstHeader,
  exstHeaders,
  HEADER,
  SECTOR,
  type StreamRow,
  streamTable,
} from "@psx/formats/exst";
import {type VoiceText, voiceTexts} from "@psx/formats/exst-text";
import {plainText} from "@psx/formats/mgs";
import {type ExstStream, type FoundTrack, openChd, soundOf} from "./cdda";
import {blobSource, chdSource, type Source} from "./sources";

const PACK = /(^|\/)PACK\.DAT(;1)?$/i;
const STREAM = /(^|\/)STREAM\.DAT(;1)?$/i;
const EXE = /(^|\/)[A-Z]{4}_\d{3}\.\d\d(;1)?$/i;
/** Type of the PACK.DAT entry that holds the headers. */
const HEADERS = 0xc;
/** Types of the entries whose scripts name voice streams. */
const TEXTS = new Set([0x4b, 0x97, 0x1fb]);
const MAX_ENTRY = 1 << 20;
const ENTRIES = 0x40;
const MAX_FOLDERS = 4096;

/** A stream that plays once and is longer than this is music, not a scene: the disc has one. */
const LONG_SEC = 240;
/** Passes of a loop that are played before it fades. */
const PASSES = 2;
const FADE_SEC = 8;

/** A stream's audio as stored, and what the player does with it. */
export interface ExstAudio {
  data: Uint8Array;
  channels: number;
  mix: [number[], number[]];
  /** Bytes of one channel before the next one's. */
  turn: number;
  /** Samples of the fade at the end; 0 when it plays once. */
  fade: number;
  /** 16-bit samples instead of SPU-ADPCM. */
  pcm?: boolean;
}

interface PackEntry {
  at: number;
  size: number;
  type: number;
}

/** The entries of PACK.DAT's folders that hold headers or voice text. */
async function entriesOf(src: Source, pack: IsoFile): Promise<PackEntry[]> {
  const at = pack.lba * SECTOR;
  const first = await src.read(at, Math.min(SECTOR, pack.size));
  if (first.length < SECTOR) return [];
  // the first folder's data follows the folders, so it tells how many there are
  const end = u32(first, ENTRIES);
  if (!end || end % SECTOR || end > MAX_FOLDERS * SECTOR || end > pack.size) return [];
  const dirs = await src.read(at, end);
  const out: PackEntry[] = [];
  for (let d = 0; d < end; d += SECTOR) {
    const n = Math.min(u32(dirs, d + 4), (SECTOR - ENTRIES) / 16);
    for (let p = d + ENTRIES; p < d + ENTRIES + n * 16; p += 16) {
      const size = u32(dirs, p + 4);
      const type = u32(dirs, p + 8);
      if (size <= MAX_ENTRY && (type === HEADERS || TEXTS.has(type)))
        out.push({at: at + u32(dirs, p), size, type});
    }
  }
  return out;
}

async function headersOf(src: Source, entries: PackEntry[]): Promise<(ExstHeader | null)[] | null> {
  const found = entries.filter((e) => e.type === HEADERS && e.size >= HEADER * 2);
  const blocks = await Promise.all(found.map((e) => src.read(e.at, e.size)));
  return blocks.map(exstHeaders).find((h) => h) ?? null;
}

/** Lines by stream number. Areas repeat them, a few with other timing; the fullest one is kept. */
async function textsOf(src: Source, entries: PackEntry[]): Promise<Map<number, VoiceText["cues"]>> {
  const found = entries.filter((e) => TEXTS.has(e.type));
  const tables = await Promise.all(found.map((e) => src.read(e.at, e.size)));
  const out = new Map<number, VoiceText["cues"]>();
  for (const {stream, cues} of tables.flatMap(voiceTexts))
    if (cues.length > (out.get(stream)?.length ?? 0)) out.set(stream, cues);
  return out;
}

/** What one stream of each kind is called; the kinds in the order they are listed. */
const SINGLE = {
  Music: "Music",
  "Scenes that end in music": "Scene",
  "Short pieces": "Short piece",
  Ambience: "Ambience",
  "Voice and scenes": "Stream",
};
type Kind = keyof typeof SINGLE;
const ORDER = Object.keys(SINGLE) as Kind[];

const secondsOf = (h: ExstHeader, sectors: number): number =>
  ((sectors * SECTOR) / h.channels / 16) * (28 / h.rate);

/** What a stream is. The game says only its type; the rest is read from how streams are made. */
function kindOf(h: ExstHeader, r: StreamRow): Kind {
  // only the 60 s ambience loops have levels of their own
  if (r.type === 2 || (r.type === 1 && h.mix[0][0] !== 1)) return "Ambience";
  if (h.loop !== undefined) return r.type ? "Music" : "Scenes that end in music";
  if (r.type) return "Short pieces";
  return secondsOf(h, r.sectors) > LONG_SEC ? "Music" : "Voice and scenes";
}

/** Where the files are when a disc has the three that streams need. */
export interface ExstDisc {
  exe: IsoFile;
  pack: IsoFile;
  stream: IsoFile;
}

export function exstDisc(files: IsoFile[]): ExstDisc | null {
  const [exe, pack, stream] = [EXE, PACK, STREAM].map((re) => files.find((f) => re.test(f.path)));
  return exe && pack && stream ? {exe, pack, stream} : null;
}

interface Image {
  blob: File;
  chd: boolean;
  src: Source;
}

function trackOf(image: Image, f: IsoFile, h: ExstHeader, exst: ExstStream): FoundTrack {
  const once = secondsOf(h, exst.sectors);
  const {loop, from} = exst;
  const more = loop === undefined ? 0 : (PASSES - 1) * secondsOf(h, exst.sectors - loop) + FADE_SEC;
  return {
    origin: image.blob.name,
    name: "Stream " + exst.id,
    number: 0,
    sectors: exst.sectors,
    blob: image.blob,
    at: 0,
    chd: image.chd,
    rate: h.rate,
    duration: once + more,
    folder: f.path,
    exst,
    noun: "stream",
    badge: "ADPCM",
    facts: [
      "SPU-ADPCM stream",
      soundOf(h.rate, h.channels),
      f.path,
      "stream " + exst.id,
      ...(loop === undefined ? [] : ["loops"]),
    ],
    span: {
      path: f.path,
      from,
      to: from + exst.sectors,
      file: {lba: f.lba, sectors: Math.ceil(f.size / SECTOR)},
    },
  };
}

/** The disc's streams, music first; none if its headers or table are not as expected. */
export async function findExst(image: Image, {exe, pack, stream}: ExstDisc): Promise<FoundTrack[]> {
  const entries = await entriesOf(image.src, pack);
  const heads = await headersOf(image.src, entries);
  if (!heads) return [];
  const texts = await textsOf(image.src, entries);
  const rows = streamTable(await image.src.read(exe.lba * SECTOR, exe.size), heads.length) ?? [];
  const sets = new Map(ORDER.map((k) => [k, [] as FoundTrack[]]));
  for (const [id, r] of rows.entries()) {
    const h = heads[id];
    if (!h || !r || (r.from + r.sectors) * SECTOR > stream.size) continue;
    const {channels, loop, mix} = h;
    const kind = kindOf(h, r);
    const voice = kind === "Voice and scenes";
    const from = stream.lba + r.from;
    const {sectors} = r;
    const t = trackOf(image, stream, h, {id, from, sectors, channels, loop, mix});
    const set = sets.get(kind)!;
    const cues = texts.get(id);
    if (cues) {
      t.cues = cues;
      t.subtitle = cues.map((c) => plainText(c.text)).join(" / ");
      if (voice) t.name = `${id}: ${plainText(cues[0].text)}`;
    }
    if (voice) {
      t.role = "voice";
      t.noun = "voice clip";
    } else {
      t.name = `${SINGLE[kind]} ${set.length + 1}`;
      t.part = {set: kind, name: t.name, bare: "set"};
    }
    set.push(t);
  }
  return [...sets.values()].flat().map((t, i) => ({...t, number: i + 1}));
}

/** A stream's sectors in playing order: a loop runs on into its next pass, as in the game. */
export async function readExst(t: FoundTrack): Promise<ExstAudio> {
  const {from, sectors, channels, loop, mix, bytes, skip = 0, pcm} = t.exst!;
  const turn = t.exst!.turn ?? SECTOR / channels;
  const src = t.chd ? chdSource(await openChd(t.blob)) : blobSource(t.blob);
  const once = await src.read(from * SECTOR + skip, bytes ?? sectors * SECTOR);
  if (loop === undefined || loop >= sectors) return {data: once, channels, mix, turn, fade: 0, pcm};
  const pass = once.subarray(loop * SECTOR);
  const perSector = ((SECTOR / channels) >> 4) * 28;
  const tail = Math.ceil((FADE_SEC * t.rate) / perSector) * SECTOR;
  const data = new Uint8Array(once.length + (PASSES - 1) * pass.length + tail);
  data.set(once);
  for (let at = once.length; at < data.length; at += pass.length)
    data.set(pass.subarray(0, data.length - at), at);
  return {data, channels, mix, turn, fade: Math.floor(FADE_SEC * t.rate)};
}
