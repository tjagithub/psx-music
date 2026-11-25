import { CdPlayer, wavBlob } from '../audio/cd';
import type { TrackEntry } from '../library/library';
import { SECTOR } from '../scan/cdda';
import type { ScanReply } from '../scan/worker';
import { Waveform } from './waveform';

export interface DeckHost {
  /** Called when a track takes over from a song. */
  takeOver(t: TrackEntry): void;
  /** Called when a track is dropped for a song: the visualizer goes back to the piano roll. */
  release(): void;
  status(s: string): void;
}

/** Plays CD audio tracks in place of songs: loading, PCM from the scan worker for CHDs, and the waveform. */
export class CdDeck {
  readonly audio = new CdPlayer();
  readonly wave = new Waveform();
  track: TrackEntry | null = null;
  private loads = 0;
  private waits = new Map<number, { ok: (d: Uint8Array) => void; fail: (e: Error) => void }>();
  private nextId = 0;

  constructor(
    private worker: Worker,
    private host: DeckHost,
  ) {
    this.wave.onSeek = (sec) => this.audio.seek(sec);
  }

  /** Takes PCM replies from the scan worker; false for other messages. */
  handle(m: ScanReply): boolean {
    if (m.t !== 'pcm') return false;
    const w = this.waits.get(m.id);
    this.waits.delete(m.id);
    if (m.pcm) w?.ok(m.pcm);
    else w?.fail(new Error(m.error ?? 'no audio'));
    return true;
  }

  /** 16-bit LE stereo PCM: read straight from a raw image, decoded by the scan worker from a CHD. */
  pcm(t: TrackEntry): Promise<Uint8Array> {
    if (!t.chd) return t.blob.slice(t.at, t.at + t.sectors * SECTOR).arrayBuffer().then((b) => new Uint8Array(b));
    const id = ++this.nextId;
    const { origin, name, number, sectors, blob, at, chd } = t;
    this.worker.postMessage({ t: 'pcm', id, track: { origin, name, number, sectors, blob, at, chd } });
    return new Promise((ok, fail) => this.waits.set(id, { ok, fail }));
  }

  async wav(t: TrackEntry): Promise<Blob> {
    return wavBlob(t.chd ? new Blob([(await this.pcm(t)) as BlobPart]) : t.blob.slice(t.at, t.at + t.sectors * SECTOR));
  }

  async load(t: TrackEntry, autoplay: boolean, at = 0): Promise<void> {
    const my = ++this.loads;
    this.track = t;
    this.wave.el.hidden = false;
    this.wave.set(null, t.duration, t.label);
    this.host.takeOver(t);
    try {
      if (!t.chd) await this.audio.load(await this.wav(t), autoplay, at);
      const pcm = await this.pcm(t);
      if (my !== this.loads) return;
      if (t.chd) await this.audio.load(wavBlob(new Blob([pcm as BlobPart])), autoplay, at);
      this.wave.set(pcm, t.duration, t.label);
    } catch (err) {
      if (my === this.loads) this.host.status('Could not play ' + t.label + ': ' + String(err));
    }
  }

  unload(): void {
    if (!this.track) return;
    this.loads++;
    this.audio.unload();
    this.track = null;
    this.wave.el.hidden = true;
    this.host.release();
  }
}
