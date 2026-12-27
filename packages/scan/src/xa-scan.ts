import type {IsoFile} from "@psx/disc/iso9660";
import {u16, u32} from "@psx/disc/bytes";
import {XaDecoder, xaFormat, xaSamples} from "@psx/disc/xa";
import {type FoundTrack, openChd, soundOf} from "./cdda";
import {rawBin, rawChd, type RawReader} from "./sources";

const RAW = 2352;
const CHUNK = 2048;
const HEAD = 32;
/** Shorter streams are speech or sound effects. */
const MIN_SEC = 10;
/** A movie's only soundtrack is worth listing even when short: company logos run 5 to 10 s. */
const MIN_MOVIE_SEC = 2;

/** Sectors (32 MB) of a CHD's sparse audio file that are worth reading to find every stream. */
const MAX_WALK = 1 << 14;

/**
 * Mode 2 Form 2 with the audio flag: games also pad interleaves with audio-flagged Form 1 filler
 * that decodes to clicks.
 */
const isAudio = (d: Uint8Array, o: number): boolean =>
  d[o + 15] === 2 && (d[o + 18] & 0x24) === 0x24;
const baseName = (p: string): string => p.replace(/^.*\//, "");
/** Video frame number in an STR sector holding a frame's first chunk (0x0160 header), else -1. */
const strFrame = (d: Uint8Array, o: number): number =>
  u16(d, o + 24) === 0x160 && u16(d, o + 28) === 0 ? u32(d, o + 32) : -1;
const seconds = (e: Open): number =>
  (e.count * xaSamples(xaFormat(e.coding))) / xaFormat(e.coding).rate;

interface Open {
  fileNo: number;
  channel: number;
  from: number;
  last: number;
  count: number;
  coding: number;
  /** Distance between the first two sectors: the interleave. */
  step?: number;
}

/**
 * Splits audio sectors into streams by file number and channel, ending one at an end-of-file flag
 * or a jump well past the interleave.
 */
class Streams {
  private readonly open = new Map<number, Open>();
  readonly done: Open[] = [];

  /** Adds the audio sector at o (disc sector lba); eof: it closed its stream. */
  add(d: Uint8Array, o: number, lba: number): {e: Open; eof: boolean} {
    const key = (d[o + 16] << 8) | d[o + 17];
    let e = this.open.get(key);
    // Silent Hill packs pieces of a channel back to back without end-of-file flags.
    if (e?.step !== undefined && lba - e.last > Math.max(64, 4 * e.step)) {
      this.done.push(e);
      e = undefined;
    }
    e ??= {
      fileNo: d[o + 16],
      channel: d[o + 17],
      from: lba,
      last: lba,
      count: 0,
      coding: d[o + 19],
    };
    this.open.set(key, e);
    if (e.count === 1) e.step = lba - e.last;
    e.count++;
    e.last = lba;
    const eof = (d[o + 18] & 0x80) !== 0;
    if (eof) {
      this.done.push(e);
      this.open.delete(key);
    }
    return {e, eof};
  }

  /** Ends every open stream: what follows is another movie. */
  cut(): void {
    this.done.push(...this.open.values());
    this.open.clear();
  }

  all(): Open[] {
    return [...this.done, ...this.open.values()];
  }
}

/** Every stream in n sectors from lba, read a chunk at a time. */
async function walk(raw: RawReader, lba: number, n: number): Promise<Open[]> {
  const streams = new Streams();
  let frame = 0;
  for (let s = 0; s < n; s += CHUNK) {
    // optilint-disable-next-line await-in-loop -- one chunk at a time keeps memory bounded
    const d = await raw(lba + s, Math.min(CHUNK, n - s));
    for (let o = 0; o < d.length; o += RAW) {
      if (isAudio(d, o)) {
        streams.add(d, o, lba + s + o / RAW);
        continue;
      }
      // Movies packed in one file (Metal Gear Solid's ZMOVIE.STR) share a channel: frame 1 again starts the next.
      const k = strFrame(d, o);
      if (k === 1 && frame > 1) streams.cut();
      if (k >= 0) frame = k;
    }
  }
  return streams.all();
}

/** Streams in the first sectors of a file, with lengths scaled to the whole file. */
function estimate(head: Uint8Array, f: IsoFile, n: number): Open[] {
  const seen = new Map<number, Open>();
  for (let o = 0; o < head.length; o += RAW) {
    if (!isAudio(head, o)) continue;
    const key = (head[o + 16] << 8) | head[o + 17];
    const e = seen.get(key) ?? {
      fileNo: head[o + 16],
      channel: head[o + 17],
      from: f.lba + o / RAW,
      last: f.lba + n - 1,
      count: 0,
      coding: head[o + 19],
    };
    e.count++;
    seen.set(key, e);
  }
  const k = n / (head.length / RAW);
  return [...seen.values()].map((e) => ({...e, count: Math.round(e.count * k)}));
}

interface Place {
  f: IsoFile;
  blob: Blob;
  origin: string;
  chd: boolean;
  guess: boolean;
  /** The file starts with STR video frames. */
  video: boolean;
}

/** Tracks for a file's long enough streams: named after the file when it has one, else by channel. */
function name(streams: Open[], p: Place, first: number): FoundTrack[] {
  const min = p.video && streams.length === 1 ? MIN_MOVIE_SEC : MIN_SEC;
  const keep = streams
    .filter((e) => seconds(e) >= min)
    .sort((a, b) => a.channel - b.channel || a.from - b.from);
  const perChannel = new Map<number, number>();
  for (const e of keep) perChannel.set(e.channel, (perChannel.get(e.channel) ?? 0) + 1);
  const seen = new Map<number, number>();
  return keep.map((e, i) => {
    const k = (seen.get(e.channel) ?? 0) + 1;
    seen.set(e.channel, k);
    const name =
      keep.length === 1
        ? baseName(p.f.path)
        : "Channel " + e.channel + ((perChannel.get(e.channel) ?? 0) > 1 ? " · " + k : "");
    const xa = {
      path: p.f.path,
      fileNo: e.fileNo,
      channel: e.channel,
      from: e.from,
      to: e.last + 1,
      coding: e.coding,
    };
    const {blob, origin, chd} = p;
    return {
      origin,
      name,
      number: first + i,
      sectors: e.count,
      blob,
      at: 0,
      chd,
      rate: xaFormat(e.coding).rate,
      duration: seconds(e),
      folder: p.f.path,
      xa,
      noun: "XA stream",
      badge: "XA",
      facts: [
        "XA-ADPCM",
        soundOf(xaFormat(e.coding).rate, (e.coding & 3) === 1 ? 2 : 1),
        p.f.path,
        `channel ${e.channel} (file ${e.fileNo})`,
      ],
      estimated: p.guess || undefined,
    };
  });
}

/** XA-ADPCM streams in the files of a disc. */
export async function findXa(
  raw: RawReader,
  files: IsoFile[],
  blob: Blob,
  origin: string,
  chd: boolean,
): Promise<FoundTrack[]> {
  const out: FoundTrack[] = [];
  for (const f of files) {
    if (f.size < 64 << 10) continue;
    const n = Math.ceil(f.size / 2048);
    // optilint-disable-next-line await-in-loop -- files are read one at a time
    const head = await raw(f.lba, Math.min(n, HEAD));
    let audio = 0;
    let video = false;
    for (let o = 0; o < head.length; o += RAW) {
      if (isAudio(head, o)) audio++;
      else if (strFrame(head, o) >= 0) video = true;
    }
    if (!audio) continue;
    // Decompressing a whole movie from a CHD to find its audio costs seconds: its length is estimated instead.
    const sparse = audio < head.length / RAW / 2;
    const guess = chd && sparse && (video || n > MAX_WALK);
    // optilint-disable-next-line await-in-loop -- files are read one at a time
    const streams = guess ? estimate(head, f, n) : await walk(raw, f.lba, n);
    out.push(...name(streams, {f, blob, origin, chd, guess, video}, out.length + 1));
  }
  return out;
}

/** Out, or a larger copy of it when it holds fewer than need values. */
function withRoom(
  out: Int16Array<ArrayBuffer>,
  need: number,
  per: number,
): Int16Array<ArrayBuffer> {
  if (need <= out.length) return out;
  const grown = new Int16Array(Math.max(out.length * 2, per * 64));
  grown.set(out);
  return grown;
}

/**
 * Decodes an XA stream to 16-bit little-endian stereo at its own rate, split exactly as the scan
 * split it.
 */
export async function readXa(t: FoundTrack): Promise<Uint8Array> {
  const x = t.xa;
  if (!x) throw new Error("not an XA stream");
  const raw = t.chd ? rawChd(await openChd(t.blob)) : rawBin(t.blob);
  const dec = new XaDecoder(xaFormat(x.coding));
  const per = xaSamples(dec.fmt) * 2;
  let out = new Int16Array(t.sectors * per);
  let at = 0;
  const streams = new Streams();
  let end = false;
  for (let s = x.from; s < x.to && !end; s += CHUNK) {
    // optilint-disable-next-line await-in-loop -- one chunk at a time keeps memory bounded
    const d = await raw(s, Math.min(CHUNK, x.to - s));
    for (let o = 0; o < d.length && !end; o += RAW) {
      if (!isAudio(d, o) || d[o + 16] !== x.fileNo || d[o + 17] !== x.channel) continue;
      const step = streams.add(d, o, s + o / RAW);
      end = step.e.from !== x.from;
      if (end) break;
      out = withRoom(out, at * 2 + per, per);
      at += dec.sector(d, o, out, at);
      end = step.eof;
    }
  }
  return new Uint8Array(out.buffer, 0, at * 4);
}
