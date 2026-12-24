import type {Bank} from "../player/types";
import {type AlbumSink, playlist} from "./album";

/**
 * The playlist of every track not failed or cancelled, with its rendered length or else the
 * expected one.
 */
export function albumPlaylist(
  album: string,
  items: AlbumItem[],
  sec: (number | undefined)[],
  dropped: Set<number>,
): Uint8Array {
  return playlist(
    album,
    items.flatMap((it, i) =>
      dropped.has(i) ? [] : [{file: it.file, title: it.title, sec: sec[i] ?? it.expect}],
    ),
  );
}
import type {RenderJob, RenderReply} from "./render-worker";
import RenderWorker from "./render-worker.ts?worker";
import {workerCap} from "@psx/scan/job-queue";

export const RENDERERS = workerCap(navigator.hardwareConcurrency || 4);
export type TrackState = "queued" | "rendering" | "saving" | "done" | "failed" | "cancelled";

export interface AlbumItem extends Omit<RenderJob, "bank"> {
  title: string;
  file: string;
  bank: Bank;
  /** Expected length in seconds, for the progress bar. */
  expect: number;
}

export interface AlbumUi {
  onCancel: () => void;
  progress(i: number, sec: number): void;
  state(i: number, s: TrackState, note?: string): void;
}

class Cancelled extends Error {}

/** One worker that renders one song at a time and remembers the last bank it was sent. */
class Slot {
  private w = new RenderWorker();
  private bankKey = -1;
  private fail: ((e: Error) => void) | null = null;

  run(it: AlbumItem, onProgress: (sec: number) => void): Promise<{data: Uint8Array; sec: number}> {
    return new Promise((resolve, reject) => {
      this.fail = reject;
      this.w.onmessage = (e: MessageEvent<RenderReply>) => {
        const m = e.data;
        if (m.error) reject(new Error(m.error));
        else if (m.data) resolve({data: m.data, sec: m.sec});
        else onProgress(m.sec);
      };
      this.w.onerror = (e) => reject(new Error(e.message || "worker error"));
      const {title, file, expect, bank, ...job} = it;
      this.w.postMessage({
        ...job,
        bank: this.bankKey === it.bankKey ? undefined : bank,
      } satisfies RenderJob);
      this.bankKey = it.bankKey;
    });
  }

  stop(): void {
    this.w.terminate();
    this.fail?.(new Cancelled());
  }
}

/**
 * Rendered lengths so far and the tracks dropped (failed or cancelled), shared with the sink's
 * playlist.
 */
export interface AlbumTally {
  sec: (number | undefined)[];
  dropped: Set<number>;
}

/**
 * Renders the tracks on up to `workers` workers and saves each as it finishes; the sink adds the
 * playlist.
 */
export async function runAlbum(
  items: AlbumItem[],
  album: string,
  sink: AlbumSink,
  ui: AlbumUi,
  workers = RENDERERS,
  tally: AlbumTally = {sec: [], dropped: new Set()},
) {
  const slots = Array.from({length: Math.min(workers, items.length)}, () => new Slot());
  const done: {i: number; file: string; title: string; sec: number}[] = [];
  const drop = (i: number) => {
    tally.dropped.add(i);
    sink.skip(i);
  };
  let next = 0;
  let failed = 0;
  let cancelled = false;
  let writing: Promise<void> = Promise.resolve();
  ui.onCancel = () => {
    cancelled = true;
    for (const s of slots) s.stop();
  };
  await Promise.all(
    slots.map(async (slot) => {
      while (!cancelled && next < items.length) {
        const i = next++;
        const it = items[i];
        ui.state(i, "rendering");
        try {
          const r = await slot.run(it, (sec) => ui.progress(i, sec));
          ui.state(i, "saving");
          writing = writing.catch(() => {}).then(() => sink.write(i, it.file, r.data));
          await writing;
          done.push({i, file: it.file, title: it.title, sec: r.sec});
          tally.sec[i] = r.sec;
          ui.state(i, "done");
        } catch (e) {
          drop(i);
          if (cancelled) ui.state(i, "cancelled");
          else {
            failed++;
            ui.state(i, "failed", (e as Error).message);
          }
        }
      }
    }),
  );
  for (const s of slots) s.stop();
  for (let i = next; i < items.length; i++) {
    drop(i);
    ui.state(i, "cancelled");
  }
  await sink.close(albumPlaylist(album, items, tally.sec, tally.dropped)).catch(() => {});
  return {done, failed, cancelled, sec: done.reduce((t, d) => t + d.sec, 0)};
}
