import {batch, signal} from "@preact/signals-core";
import type {BankEntry, SongEntry, TrackEntry} from "../library/library";
import type {Options, Snapshot} from "../player/types";

/** What is on: a song with its bank, or a stream. */
export type Current =
  | {song: SongEntry; bank: BankEntry | null; track?: undefined}
  | {track: TrackEntry; song?: undefined; bank?: undefined};

/** A row of the sidebar. */
export type Pick = {kind: "song" | "bank" | "vag" | "track"; id: number};

export type TabId = "viz" | "rack" | "inst" | "banks" | "spec" | "subs" | "sun";

/** The state the parts of the page share. Views redraw when a signal gets a new value. */
export class Session {
  /** Every load sets a new object, so a new bank or length for the same song redraws too. */
  readonly current = signal<Current | null>(null);
  readonly selected = signal<Pick | null>(null);
  readonly tab = signal<TabId>("viz");
  /** Replaced by setOptions, never changed in place. */
  readonly opts = signal<Options>({
    reverbType: 3,
    reverbDepth: 0x3000,
    reverbMode: "tone",
    master: 1,
  });
  /** The library changes in place, so these count its changes: files added, songs retimed. */
  readonly added = signal(0);
  readonly retimed = signal(0);
  /** The reverb for songs without a game default: the last one picked while such a song played. */
  userReverb = {reverbType: 3, reverbDepth: 0x3000};
  /** Not a signal: the draw loop reads it on every frame. */
  snap: Snapshot | null = null;
  private snapAt = 0;

  get song(): SongEntry | null {
    return this.current.value?.song ?? null;
  }

  get track(): TrackEntry | null {
    return this.current.value?.track ?? null;
  }

  /** Puts a song or stream on and selects its row. */
  show(c: Current): void {
    batch(() => {
      this.current.value = c;
      this.selected.value = c.song
        ? {kind: "song", id: c.song.id}
        : {kind: "track", id: c.track.id};
    });
  }

  setOptions(o: Options): void {
    this.opts.value = {...this.opts.value, ...o};
  }

  /** The reverb a song starts with: its game's, or the user's. */
  reverbFor({seq}: SongEntry): {reverbType: number; reverbDepth: number} {
    return seq.reverb
      ? {reverbType: seq.reverb.type, reverbDepth: seq.reverb.depth}
      : this.userReverb;
  }

  /** Sets what the user changed; only a song without its own reverb makes it the user's reverb. */
  pickOptions(o: Options): void {
    this.setOptions(o);
    if (this.song?.seq.reverb) return;
    const {reverbType = this.userReverb.reverbType, reverbDepth = this.userReverb.reverbDepth} = o;
    this.userReverb = {reverbType, reverbDepth};
  }

  setSnapshot(s: Snapshot): void {
    this.snap = s;
    this.snapAt = performance.now();
  }

  /** The song's time now, moved on from the last snapshot by up to 50 ms. */
  time(): number {
    const t = this.snap?.time ?? 0;
    return this.snap?.playing ? t + Math.min(0.05, (performance.now() - this.snapAt) / 1000) : t;
  }
}
