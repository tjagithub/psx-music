export interface MediaKeyEvents {
  play(): void;
  stop(): void;
  prev(): void;
  next(): void;
  seek(sec: number): void;
}

/**
 * 10 s of silence as a WAV: browsers hand media keys only to a playing media element of 5 s or
 * more.
 */
function silence(): string {
  const rate = 8000;
  const n = rate * 10;
  const v = new DataView(new ArrayBuffer(44 + n));
  const text = (at: number, s: string) =>
    new Uint8Array(v.buffer).set(new TextEncoder().encode(s), at);
  text(0, "RIFF");
  v.setUint32(4, 36 + n, true);
  text(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate, true);
  v.setUint16(32, 1, true);
  v.setUint16(34, 8, true);
  text(36, "data");
  v.setUint32(40, n, true);
  new Uint8Array(v.buffer, 44).fill(128);
  return URL.createObjectURL(new Blob([v.buffer], {type: "audio/wav"}));
}

/**
 * Media keys and the system's now-playing controls. The engine plays through Web Audio, which
 * browsers ignore here, so a silent media element plays beside it.
 */
export class MediaKeys {
  private keep: HTMLAudioElement | null = null;
  private playing = false;
  private shownAt = -1;
  /** True while a media element of the page plays the track itself (CD and XA audio). */
  own = false;

  constructor(ev: MediaKeyEvents) {
    const ms = typeof navigator === "undefined" ? undefined : navigator.mediaSession;
    if (!ms) return;
    const on = (a: MediaSessionAction, fn: MediaSessionActionHandler) => {
      try {
        ms.setActionHandler(a, fn);
      } catch {}
    };
    on("play", () => !this.playing && ev.play());
    on("pause", () => this.playing && ev.play());
    on("stop", () => ev.stop());
    on("previoustrack", () => ev.prev());
    on("nexttrack", () => ev.next());
    on("seekto", (d) => d.seekTime !== undefined && ev.seek(d.seekTime));
  }

  /** The title and artist the system shows. */
  show(title: string, artist: string): void {
    if (!navigator.mediaSession) return;
    navigator.mediaSession.metadata = new MediaMetadata({title, artist, album: "PSX Music"});
    this.shownAt = -1;
  }

  /** Called each frame with the transport's state. */
  update(time: number, duration: number, playing: boolean): void {
    const ms = navigator.mediaSession;
    if (!ms) return;
    if (playing !== this.playing) {
      this.playing = playing;
      ms.playbackState = playing ? "playing" : "paused";
      this.shownAt = -1;
    }
    this.hold(playing && !this.own);
    if (this.shownAt >= 0 && Math.abs(time - this.shownAt) < 1) return;
    this.shownAt = time;
    try {
      ms.setPositionState(
        duration > 0 ? {duration, position: Math.min(time, duration), playbackRate: 1} : undefined,
      );
    } catch {}
  }

  private hold(on: boolean): void {
    if (on && !this.keep) {
      this.keep = new Audio(silence());
      this.keep.loop = true;
    }
    const k = this.keep;
    if (!k || on !== k.paused) return;
    if (on) void k.play().catch(() => {});
    else k.pause();
  }
}
