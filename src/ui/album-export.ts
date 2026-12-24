import {
  type AlbumSink,
  albumName,
  albumSongs,
  folderSink,
  pickDir,
  planParts,
  trackFile,
  type ZipPart,
  ZipParts,
} from "../export/album";
import {
  type AlbumItem,
  type AlbumTally,
  albumPlaylist,
  RENDERERS,
  runAlbum,
} from "../export/album-job";
import type {ExportFormat} from "../export/wav";
import type {Library, SongEntry} from "../library/library";
import type {Options} from "../player/types";
import {fmtTime, h} from "./dom";
import {JobsView} from "./jobs";
import type {LibraryView} from "./library-view";

interface Deps {
  lib: Library;
  view: LibraryView;
  format: () => ExportFormat;
  /** Player options, and the reverb for songs without a game default. */
  opts: () => Options;
  userReverb: () => {reverbType: number; reverbDepth: number};
  setStatus: (s: string) => void;
  formatLabel: (f: ExportFormat) => string;
}

/**
 * The album export: every listed song rendered on a worker pool into zips or a folder, with a
 * progress popover.
 */
export class AlbumExport {
  readonly jobs = new JobsView();
  readonly zipBtn = h(
    "button",
    {
      class: "btn cancel",
      hidden: true,
      title: "Download the album as zip files (up to 2 GB each) instead of writing a folder",
    },
    "Save as zips instead",
  );

  constructor(private d: Deps) {
    this.zipBtn.onclick = () => void this.run(true);
  }

  async run(asZip = false): Promise<void> {
    const {lib, setStatus} = this.d;
    this.zipBtn.hidden = true;
    if (this.jobs.running) {
      this.jobs.el.open = true;
      return setStatus("An album export is already running");
    }
    const songs = albumSongs(this.d.view.visibleSongs(), (s) => !!lib.bank(s.bankId));
    if (songs.length === 0)
      return setStatus("No songs with a sound bank in the list: load a disc or clear the filter");
    const album = albumName(songs, this.d.view.query);
    const f = this.d.format();
    const items = this.items(songs, album, f);
    const tally: AlbumTally = {sec: [], dropped: new Set()};
    let parts: ZipPart[] | undefined;
    const zips = () => {
      const bytes = items.map((it) => it.expect * f.rate * 2 * (f.bits / 8));
      const z: ZipParts = new ZipParts(
        album,
        planParts(bytes),
        () => albumPlaylist(album, items, tally.sec, tally.dropped),
        (p, blob) => {
          this.jobs.partReady(p, blob);
          // One zip means one save dialog, so it can download by itself (not after a cancel).
          if (blob && z.parts.length === 1 && !this.jobs.cancelRequested) this.jobs.save(0);
        },
      );
      parts = z.parts;
      return z;
    };
    let sink: AlbumSink | Error =
      pickDir && !asZip && f.albumFolder ? await folderSink(album) : zips();
    if (sink instanceof Error) {
      console.warn("Album folder picker:", sink);
      if (sink.name === "AbortError") {
        this.zipBtn.hidden = false;
        return setStatus(
          "No folder granted (dialog closed, edit permission declined, or Downloads/Desktop/home picked directly; a folder inside works)",
        );
      }
      setStatus(
        "Folder access failed ("
          + sink.name
          + ": "
          + sink.message
          + "), saving zip downloads instead",
      );
      sink = zips();
    }
    const workers = Math.min(RENDERERS, items.length);
    this.jobs.start(album + " · " + this.d.formatLabel(f), items, workers, parts);
    setStatus("Rendering album " + album + " on " + workers + " workers");
    const r = await runAlbum(items, album, sink, this.jobs, workers, tally);
    const hours =
      r.sec >= 3600
        ? Math.floor(r.sec / 3600) + ":" + fmtTime(r.sec % 3600).padStart(5, "0")
        : fmtTime(r.sec);
    const what =
      (r.cancelled ? "Cancelled: " : "")
      + r.done.length
      + " of "
      + items.length
      + " tracks ("
      + hours
      + ")"
      + (r.failed ? ", " + r.failed + " failed" : "");
    const where =
      r.done.length === 0
        ? ", nothing saved"
        : parts && parts.length > 1
          ? " in " + parts.length + " zips: use Save on each part"
          : " saved to " + sink.where;
    this.jobs.finish(what + where);
    setStatus("Album " + what + where);
  }

  private items(songs: SongEntry[], album: string, f: ExportFormat): AlbumItem[] {
    const {lib} = this.d;
    return songs.map((s, i) => {
      const title = s.title || s.label;
      const reverb = s.seq.reverb
        ? {reverbType: s.seq.reverb.type, reverbDepth: s.seq.reverb.depth}
        : this.d.userReverb();
      return {
        title,
        file: trackFile(i, songs.length, title),
        seq: s.seq,
        bank: lib.bank(s.bankId)!.bank,
        bankKey: s.bankId,
        opts: {...this.d.opts(), ...reverb, loops: lib.loops, fadeSec: lib.fadeSec},
        maxSec: s.timeline.duration + 10,
        expect: s.timeline.duration,
        fmt: f,
        info: {INAM: title, IPRD: album, ITRK: String(i + 1)},
      };
    });
  }
}
