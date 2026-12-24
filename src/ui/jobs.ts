import type {ZipPart} from "../export/album";
import type {AlbumUi, TrackState} from "../export/album-job";
import {download, fmtBytes, fmtTime, h} from "./dom";

const size = (n: number) => (n >= 2 ** 30 ? (n / 2 ** 30).toFixed(2) + " GB" : fmtBytes(n));

const LABEL: Record<TrackState, string> = {
  queued: "queued",
  rendering: "rendering",
  saving: "saving",
  done: "done",
  failed: "failed",
  cancelled: "cancelled",
};

/**
 * Header icon with a progress ring; its popover lists each track of a running export with a
 * progress bar.
 */
export class JobsView implements AlbumUi {
  readonly el = h("details", {class: "jobs", hidden: true});
  running = false;
  /** Cancel was clicked during this run. */
  cancelRequested = false;
  private saves: HTMLButtonElement[] = [];
  private partNames: string[] = [];
  onCancel = () => {};
  private ring = h("span", {class: "jobs-ring"});
  private head = h("div", {class: "jobs-head"});
  private sub = h("div", {class: "jobs-sub"});
  private bar = h("div", {class: "job-bar total"}, h("i"));
  private list = h("div", {class: "jobs-list"});
  private btn = h("button", {class: "btn"}, "Cancel");
  private rows: {
    el: HTMLElement;
    state: HTMLElement;
    bar: HTMLElement;
    expect: number;
    frac: number;
    s: TrackState;
  }[] = [];

  constructor() {
    this.el.append(
      h("summary", {class: "btn jobs-btn", title: "Export progress"}, this.ring, "⤓"),
      h(
        "div",
        {class: "jobs-panel"},
        this.head,
        this.sub,
        this.bar,
        this.list,
        h("div", {class: "jobs-foot"}, this.btn),
      ),
    );
    this.btn.onclick = () => {
      if (this.running) {
        this.btn.disabled = true;
        this.cancelRequested = true;
        this.onCancel();
      } else this.el.hidden = true;
    };
    document.addEventListener("click", (e) => {
      // isTrusted: the hidden link that download() clicks is not an outside click.
      if (e.isTrusted && this.el.open && !this.el.contains(e.target as Node)) this.el.open = false;
    });
  }

  /**
   * Parts: the zips planned for the tracks, shown as a tree with a Save button each (none for a
   * folder export).
   */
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
    this.rows = tracks.map((t, i) => {
      const state = h("span", {class: "job-state"}, "queued");
      const bar = h("div", {class: "job-bar"}, h("i"));
      const el = h(
        "div",
        {class: "job-row queued"},
        h("span", {class: "job-n"}, String(i + 1)),
        h("span", {class: "job-title", title: t.title}, t.title),
        state,
        bar,
      );
      return {el, state, bar, expect: Math.max(1, t.expect), frac: 0, s: "queued" as TrackState};
    });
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

  /**
   * A zip part is complete: Save downloads it (each download is its own click, so save dialogs
   * never pile up).
   */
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
    const n = this.rows.length || 1;
    const p = this.rows.reduce((t, r) => t + r.frac, 0) / n;
    for (const r of this.rows) (r.bar.firstChild as HTMLElement).style.width = r.frac * 100 + "%";
    (this.bar.firstChild as HTMLElement).style.width = p * 100 + "%";
    this.ring.style.setProperty("--p", String(p));
    this.el.classList.toggle("busy", this.running);
    if (!this.running) return;
    const count = (s: TrackState) => this.rows.filter((r) => r.s === s).length;
    const parts = [
      count("done") + " of " + this.rows.length + " done",
      count("rendering") + " rendering on " + this.sub.dataset.workers + " workers",
    ];
    if (count("failed")) parts.push(count("failed") + " failed");
    this.sub.textContent = parts.join(" · ") + " · " + Math.round(p * 100) + "%";
  }
}
