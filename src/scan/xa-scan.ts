import type { IsoFile } from '../formats/iso9660';
import { XaDecoder, xaFormat, xaSamples } from '../formats/xa';
import { type FoundTrack, openChd } from './cdda';
import { rawBin, rawChd, type RawReader } from './sources';

const RAW = 2352;
const CHUNK = 2048;
/** Shorter streams are speech or sound effects. */
const MIN_SEC = 10;

/** Mode 2 Form 2 with the audio flag: games also pad interleaves with audio-flagged Form 1 filler that decodes to clicks. */
const isAudio = (d: Uint8Array, o: number): boolean => d[o + 15] === 2 && (d[o + 18] & 0x24) === 0x24;
const baseName = (p: string): string => p.replace(/^.*\//, '');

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

/** A jump well past the interleave starts another piece, even without an end-of-file flag. */
const jumped = (e: Open, lba: number): boolean => e.step !== undefined && lba - e.last > Math.max(64, 4 * e.step);

const HEAD = 32;

/** Streams in the first sectors of a file, with lengths scaled to the whole file. */
function estimate(head: Uint8Array, f: IsoFile, n: number): Open[] {
  const seen = new Map<number, Open>();
  for (let o = 0; o < head.length; o += RAW) {
    if (!isAudio(head, o)) continue;
    const key = (head[o + 16] << 8) | head[o + 17];
    const e = seen.get(key) ?? { fileNo: head[o + 16], channel: head[o + 17], from: f.lba, last: f.lba + n - 1, count: 0, coding: head[o + 19] };
    e.count++;
    seen.set(key, e);
  }
  const k = n / (head.length / RAW);
  return [...seen.values()].map((e) => ({ ...e, count: Math.round(e.count * k) }));
}

/** XA-ADPCM streams in the files of a disc, split by subheader file number, channel and end-of-file flag. */
export async function findXa(raw: RawReader, files: IsoFile[], blob: Blob, origin: string, chd: boolean): Promise<FoundTrack[]> {
  const out: FoundTrack[] = [];
  for (const f of files) {
    const n = Math.ceil(f.size / 2048);
    if (f.size < 64 << 10) continue;
    // optilint-disable-next-line await-in-loop -- files are read one at a time
    const head = await raw(f.lba, Math.min(n, HEAD));
    let audio = 0;
    for (let o = 0; o < head.length; o += RAW) if (isAudio(head, o)) audio++;
    if (!audio) continue;
    // Decompressing a whole movie from a CHD to find its audio costs seconds: its length is estimated instead.
    const guess = chd && audio < head.length / RAW / 2;
    const done: Open[] = guess ? estimate(head, f, n) : [];
    const open = new Map<number, Open>();
    for (let s = 0; s < n && !guess; s += CHUNK) {
      // optilint-disable-next-line await-in-loop -- one chunk at a time keeps memory bounded
      const d = await raw(f.lba + s, Math.min(CHUNK, n - s));
      for (let o = 0; o < d.length; o += RAW) {
        if (!isAudio(d, o)) continue;
        const key = (d[o + 16] << 8) | d[o + 17];
        const lba = f.lba + s + o / RAW;
        let e = open.get(key);
        if (e && jumped(e, lba)) {
          done.push(e);
          e = undefined;
        }
        if (!e) e = { fileNo: d[o + 16], channel: d[o + 17], from: lba, last: lba, count: 0, coding: d[o + 19] };
        open.set(key, e);
        if (e.count === 1) e.step = lba - e.last;
        e.count++;
        e.last = lba;
        if (d[o + 18] & 0x80) {
          done.push(e);
          open.delete(key);
        }
      }
    }
    done.push(...open.values());
    const keep = done
      .map((e) => ({ e, sec: (e.count * xaSamples(xaFormat(e.coding))) / xaFormat(e.coding).rate }))
      .filter((x) => x.sec >= MIN_SEC)
      .sort((a, b) => a.e.channel - b.e.channel || a.e.from - b.e.from);
    const perChannel = new Map<number, number>();
    for (const { e } of keep) perChannel.set(e.channel, (perChannel.get(e.channel) ?? 0) + 1);
    const seen = new Map<number, number>();
    for (const { e, sec } of keep) {
      const k = (seen.get(e.channel) ?? 0) + 1;
      seen.set(e.channel, k);
      const name = keep.length === 1 ? baseName(f.path) : 'Channel ' + e.channel + ((perChannel.get(e.channel) ?? 0) > 1 ? ' · ' + k : '');
      const xa = { path: f.path, fileNo: e.fileNo, channel: e.channel, from: e.from, to: e.last + 1, coding: e.coding };
      out.push({ origin, name, number: out.length + 1, sectors: e.count, blob, at: 0, chd, rate: xaFormat(e.coding).rate, duration: sec, folder: f.path, xa, estimated: guess || undefined });
    }
  }
  return out;
}

/** Decodes an XA stream to 16-bit little-endian stereo at its own rate. */
export async function readXa(t: FoundTrack): Promise<Uint8Array> {
  const x = t.xa;
  if (!x) throw new Error('not an XA stream');
  const raw = t.chd ? rawChd(await openChd(t.blob)) : rawBin(t.blob);
  const dec = new XaDecoder(xaFormat(x.coding));
  const per = xaSamples(dec.fmt) * 2;
  let out = new Int16Array(t.sectors * per);
  let at = 0;
  let end = false;
  const pos: Open = { fileNo: x.fileNo, channel: x.channel, from: x.from, last: x.from, count: 0, coding: x.coding };
  for (let s = x.from; s < x.to && !end; s += CHUNK) {
    // optilint-disable-next-line await-in-loop -- one chunk at a time keeps memory bounded
    const d = await raw(s, Math.min(CHUNK, x.to - s));
    for (let o = 0; o < d.length && !end; o += RAW) {
      if (!isAudio(d, o) || d[o + 16] !== x.fileNo || d[o + 17] !== x.channel) continue;
      const lba = s + o / RAW;
      if (jumped(pos, lba)) break;
      if (pos.count === 1) pos.step = lba - pos.last;
      pos.count++;
      pos.last = lba;
      if (at * 2 + per > out.length) {
        const grown = new Int16Array(Math.max(out.length * 2, per * 64));
        grown.set(out);
        out = grown;
      }
      at += dec.sector(d, o, out, at);
      end = (d[o + 18] & 0x80) !== 0;
    }
  }
  return new Uint8Array(out.buffer, 0, at * 4);
}
