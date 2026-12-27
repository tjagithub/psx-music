import {
  AUDIO,
  audioHead,
  chunkAt,
  DPCM,
  END,
  firstHead,
  HEADER,
  type Language,
  LANGUAGES,
  languageOf,
  type Mgs2Audio,
  mgs2Lines,
  splitStereo,
} from "@psx/formats/mgs2";
import {plainText, type SubCue} from "@psx/formats/mgs";
import {type CodecClip, parseCodec} from "@psx/formats/mgs2-codec";
import type {IsoFile} from "@psx/disc/iso9660";
import {type FoundTrack, openChd, voiceFacets, type VoxAudio} from "./cdda";
import {blobSource, chdSource, partOf, type Source} from "./sources";

const USER = 2048;
/** Bytes searched for the first audio header; video comes before it in MOVIE.DAT. */
const PROBE = 64 << 10;
/** Bytes held at a time; larger than any chunk. */
const WINDOW = 8 << 20;

/** A stream or script file, loose or on a disc. */
interface Item {
  path: string;
  /** Its first sector on the disc; 0 for a loose file. */
  lba: number;
  src: Source;
}

/** The file that a scan reads: a disc image, or the stream file itself. */
interface Image {
  blob: File;
  chd: boolean;
}

interface Clip {
  /** Sectors of the file, end exclusive. */
  from: number;
  to: number;
  head: Mgs2Audio;
  subs: Partial<Record<Language, SubCue[]>>;
}

/** Collects clips from chunks in file order. */
class Clips {
  readonly list: Clip[] = [];
  private from = 0;
  private head: Mgs2Audio | null = null;
  private subs: Clip["subs"] = {};

  /** Takes the chunk at p of d, which is at byte `at` of the file; returns where the next one is. */
  take(d: Uint8Array, p: number, at: number, c: {type: number; size: number}): number {
    if (c.type === AUDIO) this.head ??= audioHead(d, p);
    const lang = languageOf(c.type);
    if (lang) (this.subs[lang] ??= []).push(...mgs2Lines(d, p, c.size));
    if (c.type !== END) return at + c.size;
    const to = Math.ceil((at + c.size) / USER);
    if (this.head?.audioBytes && this.head.codec <= DPCM)
      this.list.push({from: this.from, to, head: this.head, subs: this.subs});
    this.restart(to);
    return to * USER;
  }

  restart(sector: number): void {
    this.from = sector;
    this.head = null;
    this.subs = {};
  }
}

async function clipsOf(
  f: Source,
  onProgress: (x: number) => void,
  signal?: AbortSignal,
): Promise<Clip[]> {
  const clips = new Clips();
  for (let at = 0; at + HEADER <= f.size;) {
    signal?.throwIfAborted();
    // optilint-disable-next-line await-in-loop -- one window at a time keeps memory bounded
    const d = await f.read(at, Math.min(WINDOW, f.size - at));
    const base = at;
    for (let c = chunkAt(d, 0); at - base + HEADER <= d.length; c = chunkAt(d, at - base)) {
      if (c && at - base + c.size > d.length) break;
      if (c) at = clips.take(d, at - base, at, c);
      else {
        // not a chunk: go on from the next sector
        at = (Math.floor(at / USER) + 1) * USER;
        clips.restart(at / USER);
      }
    }
    // a chunk cut off by the end of the file
    if (at === base) break;
    onProgress(Math.min(1, at / f.size));
  }
  return clips.list;
}

const secondsOf = (h: Mgs2Audio): number =>
  ((h.audioBytes / h.channels) * (h.codec === DPCM ? 1 : 28 / 16)) / h.rate;

/** Stands in every language for a line the disc never filled in, with the typos the disc has. */
const BLANK = /^(eng|english|neg|ng|a|\])$/;
const NO_CALL = "Not in a codec call";
/** Raiden and Snake make the calls, so a call is listed under whoever else is on it. */
const PLAYERS = new Set(["Raiden", "Snake"]);

/** Who a call is with. */
function contactsOf(said: CodecClip): string {
  const all = [...new Set((said.English ?? []).map((l) => l.who))];
  const others = all.filter((w) => !PLAYERS.has(w)).sort();
  return (others.length > 0 ? others : all).join(" & ") || "Unknown";
}

/** A call's lines: the script's words at the clip's times, which pair up in all but two clips. */
function callLines(c: Clip, said: CodecClip): {subs: Clip["subs"]; untimed: boolean} {
  const paired = LANGUAGES.every((l) => !said[l] || said[l].length === c.subs[l]?.length);
  const pick = (l: Language): SubCue[] =>
    (said[l] ?? [])
      .map((x, i) => ({
        at: paired ? c.subs[l]![i].at : 0,
        dur: paired ? c.subs[l]![i].dur : 0,
        text: x.text && x.who + ": " + x.text,
      }))
      .filter((x) => x.text);
  return {subs: byLanguage(pick), untimed: !paired};
}

/** Subtitles in the languages that have any. */
function byLanguage(pick: (l: Language) => SubCue[]): Clip["subs"] {
  return Object.fromEntries(
    LANGUAGES.map((l) => [l, pick(l)] as const).filter(([, l]) => l.length > 0),
  );
}

function linesOf(c: Clip, said?: CodecClip): {subs: Clip["subs"]; untimed: boolean} {
  if (said) return callLines(c, said);
  const pick = (l: Language) => (c.subs[l] ?? []).filter((x) => x.text && !BLANK.test(x.text));
  return {subs: byLanguage(pick), untimed: false};
}

function trackOf(image: Image, f: Item, c: Clip, i: number, said?: CodecClip): FoundTrack {
  const {subs: langs, untimed} = linesOf(c, said);
  const cues = langs.English ?? [];
  const vox = {
    path: f.path,
    from: f.lba + c.from,
    to: f.lba + c.to,
    channels: c.head.channels,
    file: {lba: f.lba, sectors: Math.ceil(f.src.size / USER)},
    mgs2: true,
    dpcm: c.head.codec === DPCM || undefined,
  };
  return {
    origin: image.blob.name,
    name: cues[0] ? plainText(cues[0].text) : "Clip " + (i + 1),
    number: i + 1,
    sectors: c.to - c.from,
    blob: image.blob,
    at: 0,
    chd: image.chd,
    rate: c.head.rate,
    duration: secondsOf(c.head),
    folder: f.path,
    vox,
    ...voiceFacets(vox, c.head.rate),
    subtitle: plainText(cues.map((x) => x.text).join(" / ")) || undefined,
    cues: cues.length > 0 ? cues : undefined,
    langs: Object.keys(langs).length > 0 ? langs : undefined,
    untimed: untimed || undefined,
  };
}

const isVox = (path: string): boolean => /(^|\/)VOX\.DAT$/i.test(path);
const isCodec = (path: string): boolean => /(^|\/)CODEC\.DAT$/i.test(path);

/** What the codec scripts of a CODEC.DAT say over each clip; null for other files. */
async function codecOf(f?: Item): Promise<Map<number, CodecClip> | null> {
  if (!f || !isCodec(f.path)) return null;
  const said = parseCodec(await f.src.read(0, f.src.size));
  return said.size > 0 ? said : null;
}

/** Tracks in disc order, or by who is on the call when the codec scripts are there. */
function tracksOf(
  image: Image,
  f: Item,
  clips: Clip[],
  said: Map<number, CodecClip> | null,
): FoundTrack[] {
  const tracks = clips.map((c, i) => trackOf(image, f, c, i, said?.get(c.from)));
  if (!said || !clips.some((c) => said.has(c.from))) return tracks;
  const sets = new Map<string, FoundTrack[]>();
  const rest: FoundTrack[] = [];
  for (const t of tracks) {
    const call = said.get(t.vox!.from - f.lba);
    const set = call ? contactsOf(call) : NO_CALL;
    t.part = {set, name: t.name, bare: call ? undefined : "set"};
    if (!call) rest.push(t);
    else if (sets.has(set)) sets.get(set)!.push(t);
    else sets.set(set, [t]);
  }
  const lone = [...sets.values()].filter((s) => s.length === 1).flat();
  for (const t of lone) t.part!.set = "Other calls";
  return [...[...sets.values()].filter((s) => s.length > 1), lone, rest].flat();
}

export interface Mgs2Scan {
  kind: string;
  tracks: FoundTrack[];
  warning?: string;
}

const KIND = "Metal Gear Solid 2 stream";
const UNKNOWN_AUDIO = "audio format is not supported yet";
const itemOf = (f: File): Item => ({path: f.name, lba: 0, src: blobSource(f)});

/** Clips of a loose stream file, VOX.DAT's grouped by a CODEC.DAT among `all`; null for others. */
export async function findMgs2Voice(
  f: File,
  all: File[],
  onProgress: (x: number) => void,
  signal?: AbortSignal,
): Promise<Mgs2Scan | null> {
  const item = itemOf(f);
  if (await codecOf(item)) {
    const alone = !all.some((x) => isVox(x.name));
    const warning = alone ? "open it together with VOX.DAT to group the voice clips" : undefined;
    return {kind: "Metal Gear Solid 2 codec scripts", tracks: [], warning};
  }
  const head = firstHead(await item.src.read(0, PROBE));
  if (!head) return null;
  if (head.codec > DPCM) return {kind: KIND, tracks: [], warning: "this file's " + UNKNOWN_AUDIO};
  // the scripts give sectors of VOX.DAT, which mean nothing in the other streams
  const script = isVox(f.name) && all.find((x) => isCodec(x.name));
  const said = script ? await codecOf(itemOf(script)) : null;
  const clips = await clipsOf(item.src, onProgress, signal);
  return {kind: KIND, tracks: tracksOf({blob: f, chd: false}, item, clips, said)};
}

/** The stream files of a DVD, known by how they start. */
export async function mgs2Streams(src: Source, files: IsoFile[]): Promise<IsoFile[]> {
  const dats = files.filter((f) => /\.DAT$/i.test(f.path) && f.size >= USER);
  const heads = await Promise.all(
    dats.map((f) => src.read(f.lba * USER, Math.min(PROBE, f.size)).then(firstHead)),
  );
  return dats.filter((_, i) => heads[i]);
}

/** Clips of a DVD's stream files, VOX.DAT's grouped by the CODEC.DAT beside it. */
export async function findMgs2OnDisc(
  image: Image & {src: Source; files: IsoFile[]; streams: IsoFile[]},
  onProgress: (x: number) => void,
  signal?: AbortSignal,
): Promise<FoundTrack[]> {
  const item = (f: IsoFile): Item => ({
    path: f.path,
    lba: f.lba,
    src: partOf(image.src, f.lba * USER, f.size),
  });
  const total = image.streams.reduce((n, f) => n + f.size, 0);
  const out: FoundTrack[] = [];
  let done = 0;
  for (const f of image.streams) {
    const beside = f.path.replace(/[^/]*$/, "CODEC.DAT").toUpperCase();
    const script = isVox(f.path) && image.files.find((x) => x.path.toUpperCase() === beside);
    // optilint-disable-next-line await-in-loop -- one file at a time keeps memory bounded
    const said = script ? await codecOf(item(script)) : null;
    // optilint-disable-next-line await-in-loop -- as above
    const clips = await clipsOf(
      item(f).src,
      (x) => onProgress((done + x * f.size) / total),
      signal,
    );
    for (const t of tracksOf(image, item(f), clips, said)) out.push({...t, number: out.length + 1});
    done += f.size;
  }
  return out;
}

/** A clip's audio chunks after the audio header. */
export async function readMgs2(t: FoundTrack): Promise<VoxAudio> {
  const {from, to, channels, dpcm} = t.vox!;
  const src = t.chd ? chdSource(await openChd(t.blob)) : blobSource(t.blob);
  const d = await src.read(from * USER, (to - from) * USER);
  const parts: Uint8Array[] = [];
  let header = true;
  for (let p = 0, c = chunkAt(d, 0); c && c.type !== END; p += c.size, c = chunkAt(d, p)) {
    if (c.type !== AUDIO) continue;
    const audio = d.subarray(p + HEADER, p + c.size);
    if (!header) parts.push(channels === 2 && !dpcm ? splitStereo(audio) : audio);
    header = false;
  }
  return {channels, parts, dpcm};
}
