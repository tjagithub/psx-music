import type {Meter} from "@psx/formats/meter";
import {fileSafe} from "../export/album";
import {
  type Exported,
  type SongJob,
  songMidi,
  songNotes,
  songSf2,
  songStems,
  songWav,
} from "../export/song";
import type {ExportFormat} from "../export/wav";
import type {Library} from "../library/library";
import type {CdDeck} from "./cd-deck";
import {download, fmtTime} from "./dom";
import type {Session} from "./session";

interface Deps {
  lib: Library;
  deck: CdDeck;
  session: Session;
  format: () => ExportFormat;
  /** Muted channels, left out of a WAV. */
  mute: () => number;
  /** The piano roll's bar grid, so a downbeat or meter picked there carries over. */
  bars: () => Meter | null;
  setStatus: (s: string) => void;
}

export const formatLabel = (f: ExportFormat): string =>
  f.rate / 1000 + " kHz " + (f.bits === 32 ? "32-bit float" : f.bits + "-bit");

const save = ({blob, name}: Exported): void => download(blob, name);

/** The transport's export buttons for the current song or track. */
export function exportActions({lib, deck, session, format, mute, bars, setStatus}: Deps) {
  /** The song with its bank; says so and returns null when either is missing. */
  const job = (): SongJob | null => {
    const {song} = session;
    const bank = song && lib.bank(song.bankId);
    if (song && bank)
      return {
        song,
        bank,
        opts: {...session.opts.value, loops: lib.loops, fadeSec: lib.fadeSec},
        format: format(),
      };
    setStatus("Select a song with a sound bank first");
    return null;
  };
  return {
    exportWav: async () => {
      const {track} = session;
      if (track) return download(await deck.wav(track), fileSafe(track.label) + ".wav");
      const j = job();
      if (!j) return;
      j.opts.mute = mute();
      const name = fileSafe(j.song.label);
      const wav = await songWav(j, (s) => setStatus("Rendering " + name + " — " + fmtTime(s)));
      save(wav);
      setStatus(
        "Rendered " + name + " (" + fmtTime(wav.seconds) + ", " + formatLabel(j.format) + ")",
      );
    },
    exportStems: async () => {
      const j = job();
      if (!j) return;
      const name = fileSafe(j.song.label);
      const zip = await songStems(j, (sec, stem) =>
        setStatus("Rendering stems of " + name + " — " + stem + ", " + fmtTime(sec)),
      );
      save(zip);
      setStatus("Saved " + zip.count + " stems of " + name);
    },
    exportMidi: () => {
      const {song} = session;
      if (song) save(songMidi(song, lib.bank(song.bankId), lib.loops, lib.fadeSec));
    },
    exportNotes: () => {
      if (!session.song) return setStatus("Select a song first");
      save(songNotes(session.song, bars()));
    },
    exportSf2: () => {
      const j = job();
      if (!j) return;
      save(songSf2(j.song, j.bank));
      setStatus(
        "Saved " + j.bank.label + ".sf2 — load it in your MIDI player or DAW with the song’s .mid",
      );
    },
  };
}
