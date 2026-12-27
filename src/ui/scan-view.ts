import type {Library} from "../library/library";
import {scanSummary} from "../library/summary";
import type {ScanClient} from "../scan/client";
import type {FileFound, ScanEvent} from "../scan/plan";
import {h} from "./dom";
import {droppedFiles} from "./files";
import {ScanJobs} from "./scan-jobs";

interface Deps {
  lib: Library;
  scans: ScanClient;
  onFile: (f: FileFound) => void;
  setStatus: (s: string) => void;
}

// Fetched here because a worker would resolve the URL against itself.
const loadGlyphs = (): Promise<Record<string, string> | undefined> =>
  fetch("./mgs-glyphs.local.json")
    .then((r) => (r.ok && r.headers.get("content-type")?.includes("json") ? r.json() : undefined))
    .catch(() => {});

/** Opening files: the buttons, dropping on the page, and the scan's progress. */
export class ScanView {
  readonly jobs = new ScanJobs();
  readonly drop = h("div", {class: "drop"}, "Drop to scan");
  /** The open buttons and their hidden inputs. */
  readonly buttons: HTMLElement[];
  private readonly glyphs = loadGlyphs();
  private open = 0;

  constructor(private readonly d: Deps) {
    const files = h("input", {type: "file", multiple: true, hidden: true});
    const dir = h("input", {type: "file", multiple: true, hidden: true, webkitdirectory: true});
    for (const el of [files, dir]) el.onchange = () => this.scan([...(el.files ?? [])]);
    this.buttons = [
      h("button", {class: "btn", onclick: () => files.click()}, "Open files…"),
      h("button", {class: "btn", onclick: () => dir.click()}, "Open folder…"),
      files,
      dir,
    ];
    this.listen();
  }

  private listen(): void {
    window.addEventListener("dragover", (e) => {
      e.preventDefault();
      this.drop.classList.add("on");
    });
    window.addEventListener("dragleave", (e) => {
      if (!e.relatedTarget) this.drop.classList.remove("on");
    });
    window.addEventListener("drop", async (e) => {
      e.preventDefault();
      this.drop.classList.remove("on");
      if (e.dataTransfer) void this.scan(await droppedFiles(e.dataTransfer));
    });
  }

  async scan(files: File[]): Promise<void> {
    if (files.length === 0) return;
    const {scans, setStatus} = this.d;
    this.open++;
    this.jobs.start();
    setStatus("Scanning " + files.length + " file(s)…");
    try {
      await scans.scan(
        files,
        await this.glyphs,
        (e) => this.event(e),
        (t) => this.jobs.add(t),
      );
    } finally {
      this.open--;
      if (this.open === 0) this.ended();
    }
  }

  private event(e: ScanEvent): void {
    if (e.t === "file") this.d.onFile(e);
    else this.d.setStatus("Scanning " + e.file + " — " + Math.round(e.frac * 100) + "%");
  }

  private ended(): void {
    const stopped = this.jobs.finish();
    this.d.setStatus(scanSummary(this.d.lib) + (stopped ? " — " + stopped : ""));
  }
}
