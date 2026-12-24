import type {ZipPart} from "../export/album";
import type {AlbumUi, TrackState} from "../export/album-job";
import {download, fmtBytes, fmtTime, h} from "./dom";
import {type JobRow, JobsPanel} from "./jobs-panel";

const size = (n: number) => (n >= 2 ** 30 ? (n / 2 ** 30).toFixed(2) + " GB" : fmtBytes(n));

const LABEL: Record<TrackState, string> = {
  queued: "queued",
  rendering: "rendering",
  saving: "saving",
  done: "done",
  failed: "failed",
  cancelled: "cancelled",
};

interface TrackRow extends JobRow {
  expect: number;
  s: TrackState;
}

/** The progress popover of an album export: each track, under its zip if there are zips. */
export class JobsView extends JobsPanel<TrackRow> implements AlbumUi {
  /** Cancel was clicked during this run. */
  cancelRequested = false;
  private saves: HTMLButtonElement[] = [];
  private partNames: string[] = [];
  onCancel = () => {};

  constructor() {
    super("Export progress", "⤓");
  }

  protected cancelAll(): void {
    this.cancelRequested = true;
    this.onCancel();
  }

  /** Parts: the zips planned for the tracks, each with a Save button (none for a folder). */
  start(
    title: string,
    tracks: {title: string; expect: number}[],
    workers: number,
    parts?: ZipPart[],
  ): void {
    this.running = true;
    this.cancelRequested = false;
    this.head.textContent = title;
    this.btn.textContent = "Cancel";
    this.btn.disabled = false;
    this.rows = tracks.map((t, i) => ({
      ...this.row(i + 1, t.title, "queued"),
      expect: Math.max(1, t.expect),
      s: "queued",
    }));
    this.saves = [];
    this.partNames = parts?.map((p) => p.name) ?? [];
    if (parts) {
      this.list.replaceChildren(
        ...parts.map((p) => {
          const save = h(
            "button",
            {
              class: "btn job-save",
              disabled: true,
              title: "Rendering: Save turns on once all of this part is done",
            },
            "Save",
          );
          this.saves.push(save);
          const range = p.tracks.length
            ? "tracks " + (p.tracks[0] + 1) + "–" + (p.tracks.at(-1)! + 1)
            : "";
          return h(
            "div",
            {class: "job-part"},
            h(
              "div",
              {class: "job-part-head"},
              h("span", {class: "job-title", title: p.name}, p.name),
              h("span", {class: "job-state"}, range),
              save,
            ),
            h("div", {class: "job-part-tracks"}, ...p.tracks.map((i) => this.rows[i].el)),
          );
        }),
      );
    } else {
      this.list.replaceChildren(...this.rows.map((r) => r.el));
    }
    this.sub.dataset.workers = String(workers);
    this.el.hidden = false;
    // After the click that started the export, which would otherwise close it as an outside click.
    setTimeout(() => (this.el.open = true));
    this.update();
  }

  /** A zip part is complete: Save downloads it, one click each so save dialogs never pile up. */
  partReady(p: number, blob: Blob | null): void {
    const b = this.saves[p];
    if (!b) return;
    if (!blob) {
      b.textContent = "Empty";
      b.title = "No track of this part was rendered";
      return;
    }
    b.disabled = false;
    b.textContent = "Save · " + size(blob.size);
    b.title = "Download " + this.partNames[p];
    b.onclick = () => {
      download(blob, this.partNames[p]);
      b.textContent = "Saved ✓ · " + size(blob.size);
      b.classList.add("saved");
    };
  }

  /** Downloads part p as if its Save button were clicked. */
  save(p: number): void {
    this.saves[p]?.click();
  }

  progress(i: number, sec: number): void {
    const r = this.rows[i];
    r.frac = Math.min(0.98, sec / r.expect);
    r.state.textContent = fmtTime(sec) + " / " + fmtTime(r.expect);
    this.update();
  }

  state(i: number, s: TrackState, note?: string): void {
    const r = this.rows[i];
    r.s = s;
    if (s === "done") r.frac = 1;
    r.el.className = "job-row " + s;
    if (s !== "rendering") r.state.textContent = LABEL[s];
    r.state.title = note ?? "";
    this.update();
  }

  finish(text: string): void {
    this.running = false;
    this.btn.textContent = "Close";
    this.btn.disabled = false;
    this.sub.textContent = text;
    this.update();
  }

  private update(): void {
    const p = this.draw();
    if (!this.running) return;
    const parts = [
      this.count("done") + " of " + this.rows.length + " done",
      this.count("rendering") + " rendering on " + this.sub.dataset.workers + " workers",
    ];
    if (this.count("failed")) parts.push(this.count("failed") + " failed");
    this.sub.textContent = parts.join(" · ") + " · " + Math.round(p * 100) + "%";
  }
}
