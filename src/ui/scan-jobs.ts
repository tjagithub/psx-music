import type {ScanRow, ScanTask} from "../scan/client";
import {h} from "./dom";
import {type JobRow, JobsPanel} from "./jobs-panel";

interface DiscRow extends JobRow {
  task: ScanTask;
  next: HTMLElement;
  stop: HTMLElement;
}

/** The progress popover of the scan queue: each disc, with its own cancel and scan-next buttons. */
export class ScanJobs extends JobsPanel<DiscRow> {
  constructor() {
    super("Scan progress", "◎");
    this.el.classList.add("scans");
    this.head.textContent = "Scanning discs";
  }

  protected cancelAll(): void {
    for (const r of this.rows) r.task.cancel();
  }

  /** Files were opened: a scan already running keeps its rows and the new ones follow. */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.rows = [];
    this.list.replaceChildren();
    this.btn.textContent = "Cancel all";
  }

  add(task: ScanTask): ScanRow {
    const next = h("button", {class: "job-act", title: "Scan this next"}, "↑");
    const stop = h("button", {class: "job-act", title: "Cancel this one"}, "×");
    const base = this.row(this.rows.length + 1, task.name, "waiting", next, stop);
    const r: DiscRow = {...base, task, next, stop};
    next.onclick = () => {
      task.first();
      this.list.insertBefore(r.el, this.list.querySelector(".queued"));
    };
    stop.onclick = () => task.cancel();
    this.rows.push(r);
    this.list.append(r.el);
    this.btn.disabled = false;
    this.el.hidden = false;
    // One disc is already covered by the status line and the ring.
    if (this.rows.length > 1) this.el.open = true;
    this.update();
    return {
      progress: (frac) => {
        r.frac = Math.min(1, frac);
        this.set(r, "scanning", Math.round(r.frac * 100) + "%");
      },
      end: (s, note = "") => {
        if (s === "done") r.frac = 1;
        r.state.title = note;
        this.set(r, s, s === "done" && note ? "done ⚠" : s);
      },
    };
  }

  /** Every scan has ended; returns what did not finish, for the status line. */
  finish(): string {
    this.running = false;
    this.btn.textContent = "Close";
    this.btn.disabled = false;
    this.update();
    return this.stopped().join(", ");
  }

  private set(r: DiscRow, s: string, label: string): void {
    r.s = s;
    r.el.className = "job-row " + s;
    r.state.textContent = label;
    r.next.hidden = true;
    r.stop.hidden = s !== "scanning";
    this.update();
  }

  private stopped(): string[] {
    return ["failed", "cancelled"].filter((s) => this.count(s)).map((s) => this.count(s) + " " + s);
  }

  private update(): void {
    this.draw();
    const done = this.count("done") + " of " + this.rows.length + " done";
    this.sub.textContent = [done, ...this.stopped()].join(" · ");
  }
}
