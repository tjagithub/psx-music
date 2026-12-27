import type {Meter} from "@psx/formats/meter";
import {meterOf} from "@psx/formats/meter";
import type {BankEntry, SongEntry} from "../library/library";
import type {Options} from "../player/types";
import {fileSafe} from "./album";
import {seqToMidi} from "./midi";
import {renderSong} from "./render";
import {bankToSf2} from "./sf2";
import {gridOf, transcript} from "./transcript";
import {encodeRender, type ExportFormat} from "./wav";
import {ZipWriter} from "./zip";

/** A file to save. */
export interface Exported {
  blob: Blob;
  name: string;
}
/** A song with the bank and settings it is rendered with. */
export interface SongJob {
  song: SongEntry;
  bank: BankEntry;
  opts: Options;
  format: ExportFormat;
}

/** Seconds past the timeline that a render may run on, for releases and reverb. */
const TAIL = 10;

const titleOf = (s: SongEntry): string => s.title || s.label;

export async function songWav(
  {song, bank, opts, format}: SongJob,
  onProgress: (sec: number) => void,
): Promise<Exported & {seconds: number}> {
  const max = song.timeline.duration + TAIL;
  const {L, R} = await renderSong(song.seq, bank.bank, opts, max, onProgress);
  const blob = new Blob([encodeRender(L, R, format) as BlobPart], {type: "audio/wav"});
  return {blob, name: fileSafe(song.label) + ".wav", seconds: L.length / 44100};
}

/** A zip with one WAV per channel the song uses. */
export async function songStems(
  {song, bank, opts, format}: SongJob,
  onProgress: (sec: number, stem: string) => void,
): Promise<Exported & {count: number}> {
  const used = [...Array(32).keys()].filter((c) => (song.timeline.channels >>> c) & 1);
  const zip = new ZipWriter();
  const firstProg = new Map<number, number | undefined>();
  for (const n of song.timeline.notes) if (!firstProg.has(n.ch)) firstProg.set(n.ch, n.prog);
  for (const [i, c] of used.entries()) {
    const prog = firstProg.get(c);
    const label = "Channel " + (c + 1) + (prog === undefined ? "" : " (program " + prog + ")");
    // optilint-disable-next-line await-in-loop -- one stem at a time bounds memory and keeps progress in order
    const {L, R} = await renderSong(
      song.seq,
      bank.bank,
      {...opts, mute: ~(1 << c) >>> 0},
      song.timeline.duration + TAIL,
      (sec) => onProgress(sec, i + 1 + "/" + used.length + ", " + label),
    );
    zip.add(
      String(c + 1).padStart(2, "0") + " " + label + ".wav",
      encodeRender(L, R, format, format.monoStems),
    );
  }
  return {blob: zip.blob(), name: fileSafe(song.label) + " (stems).zip", count: used.length};
}

export function songMidi(
  song: SongEntry,
  bank: BankEntry | undefined,
  loops: number,
  fadeSec: number,
): Exported {
  const mid = seqToMidi(song.seq, {title: titleOf(song), loops, fadeSec, bank: bank?.bank});
  const blob = new Blob([mid as BlobPart], {type: "audio/midi"});
  return {blob, name: fileSafe(song.label) + ".mid"};
}

/** The notes as text, on the given bar grid or else the song's own. */
export function songNotes(song: SongEntry, grid: Meter | null): Exported {
  const text = transcript(song.seq, gridOf(titleOf(song), grid?.perBar ? grid : meterOf(song.seq)));
  return {
    blob: new Blob([text], {type: "text/plain"}),
    name: fileSafe(song.label) + " (notes).txt",
  };
}

/** The song's bank as a SoundFont. */
export function songSf2(song: SongEntry, bank: BankEntry): Exported {
  const sf2 = bankToSf2(bank.bank, {name: bank.label, linear: !!song.seq.linear});
  const blob = new Blob([sf2 as BlobPart], {type: "audio/x-soundfont"});
  return {blob, name: fileSafe(bank.label) + ".sf2"};
}
