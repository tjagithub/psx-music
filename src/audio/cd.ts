import {CD_RATE} from "@psx/scan/cdda";

/** A 44-byte WAV header for 16-bit stereo PCM. */
export function wavHeader(bytes: number, rate = CD_RATE): Uint8Array {
  const h = new Uint8Array(44);
  const v = new DataView(h.buffer);
  const str = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  str(0, "RIFF");
  v.setUint32(4, 36 + bytes, true);
  str(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 2, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 4, true);
  v.setUint16(32, 4, true);
  v.setUint16(34, 16, true);
  str(36, "data");
  v.setUint32(40, bytes, true);
  return h;
}

export const wavBlob = (pcm: Blob, rate = CD_RATE): Blob =>
  new Blob([wavHeader(pcm.size, rate) as BlobPart, pcm], {type: "audio/wav"});

/**
 * Plays CD audio tracks through a media element, so a raw image streams from disk instead of
 * loading whole.
 */
export class CdPlayer {
  private audio = new Audio();
  private url = "";
  onEnded: () => void = () => {};

  constructor() {
    this.audio.preload = "auto";
    this.audio.onended = () => this.onEnded();
  }

  async load(wav: Blob, autoplay: boolean, at = 0): Promise<void> {
    this.unload();
    this.url = URL.createObjectURL(wav);
    this.audio.src = this.url;
    this.audio.currentTime = at;
    if (autoplay) await this.audio.play();
  }

  get element(): HTMLMediaElement {
    return this.audio;
  }
  get loaded(): boolean {
    return this.url !== "";
  }
  get time(): number {
    return this.audio.currentTime;
  }
  get playing(): boolean {
    return !this.audio.paused && !this.audio.ended;
  }

  toggle(): Promise<void> | void {
    if (this.audio.paused) return this.audio.play();
    this.audio.pause();
  }

  stop(): void {
    this.audio.pause();
    this.audio.currentTime = 0;
  }

  seek(sec: number): void {
    this.audio.currentTime = Math.max(0, sec);
  }

  /** The master volume control goes to 2; a media element stops at 1. */
  set volume(v: number) {
    this.audio.volume = Math.max(0, Math.min(1, v));
  }

  unload(): void {
    this.audio.pause();
    this.audio.removeAttribute("src");
    this.audio.load();
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = "";
  }
}
