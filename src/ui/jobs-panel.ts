import {h} from "./dom";

export interface JobRow {
  el: HTMLElement;
  state: HTMLElement;
  bar: HTMLElement;
  /** 0 to 1. */
  frac: number;
  s: string;
}

/** Header icon with a progress ring; its popover lists jobs with a progress bar each. */
export abstract class JobsPanel<R extends JobRow = JobRow> {
  readonly el = h("details", {class: "jobs", hidden: true});
  running = false;
  protected rows: R[] = [];
  protected head = h("div", {class: "jobs-head"});
  protected sub = h("div", {class: "jobs-sub"});
  protected list = h("div", {class: "jobs-list"});
  protected btn = h("button", {class: "btn"}, "Cancel");
  private ring = h("span", {class: "jobs-ring"});
  private bar = h("div", {class: "job-bar total"}, h("i"));

  constructor(title: string, icon: string) {
    this.el.append(
      h("summary", {class: "btn jobs-btn", title}, this.ring, icon),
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
        this.cancelAll();
      } else this.el.hidden = true;
    };
    document.addEventListener("click", (e) => {
      // isTrusted: the hidden link that download() clicks is not an outside click.
      if (e.isTrusted && this.el.open && !this.el.contains(e.target as Node)) this.el.open = false;
    });
  }

  protected abstract cancelAll(): void;

  protected row(n: number, title: string, label: string, ...actions: HTMLElement[]): JobRow {
    const state = h("span", {class: "job-state"}, label);
    const bar = h("div", {class: "job-bar"}, h("i"));
    const el = h(
      "div",
      {class: "job-row queued"},
      h("span", {class: "job-n"}, String(n)),
      h("span", {class: "job-title", title}, title),
      state,
      ...actions,
      bar,
    );
    return {el, state, bar, frac: 0, s: "queued"};
  }

  protected count(s: string): number {
    return this.rows.filter((r) => r.s === s).length;
  }

  /** Draws the bars and the ring; returns the whole run's share done. */
  protected draw(): number {
    const p = this.rows.reduce((t, r) => t + r.frac, 0) / (this.rows.length || 1);
    for (const r of this.rows) (r.bar.firstChild as HTMLElement).style.width = r.frac * 100 + "%";
    (this.bar.firstChild as HTMLElement).style.width = p * 100 + "%";
    this.ring.style.setProperty("--p", String(p));
    this.el.classList.toggle("busy", this.running);
    return p;
  }
}
