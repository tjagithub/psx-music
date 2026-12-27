import type {SongEntry} from "../library/library";
import type {Options, Snapshot} from "../player/types";

/** What is playing and how: the state the parts of the page share. */
export class Session {
  song: SongEntry | null = null;
  readonly opts: Options = {reverbType: 3, reverbDepth: 0x3000, reverbMode: "tone", master: 1};
  /** The reverb for songs without a game default: the last one picked while such a song played. */
  userReverb = {reverbType: 3, reverbDepth: 0x3000};
  snap: Snapshot | null = null;
  private snapAt = 0;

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
