import {select} from "d3-selection";
import {arc} from "d3-shape";
import type {TrackEntry} from "../library/library";
import {h} from "./dom";
import {
  around,
  buildLayout,
  callOf,
  type Layout,
  setOf,
  type Slice,
  sliceOf,
} from "../library/sunburst-data";

interface Arc {
  s: Slice;
  ring: number;
  a0: number;
  a1: number;
}
const SIZE = 560;
const C = SIZE / 2;
/** Inner and outer radius of the set, call and clip rings. */
const RINGS = [
  [64, 100],
  [100, 136],
  [136, 200],
];
const TAU = Math.PI * 2;
const NEAR = 10;
const mmss = (s: number): string =>
  Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0");
const hash = (s: string): number => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
const span = (s: Slice): string => s.at + "–" + s.end;

/** The disc map of a voice file: each clip at its sectors, in rings for set, call and clip. */
export class Sunburst {
  readonly el = h("section", {class: "sun"});
  private readonly hint = h(
    "p",
    {class: "dim"},
    "Play a voice clip to see where it sits in its file.",
  );
  private readonly info = h("div", {class: "sun-info"});
  private readonly list = h("div", {class: "sun-list"});
  private readonly zoomBtn = h("button", {onclick: () => this.setZoom(!this.zoomed)}, "");
  private readonly wrap = h("div", {class: "sun-chart"});
  private readonly g = select(this.wrap)
    .append("svg")
    .attr("viewBox", `0 0 ${SIZE} ${SIZE}`)
    .append("g")
    .attr("transform", `translate(${C} ${C})`);
  private readonly ticks = this.g.append("g").attr("class", "sun-ticks");
  private readonly arcs = this.g.append("g");
  private readonly clock = this.g.append("text").attr("class", "sun-clock").attr("y", 5);
  private layout?: Layout;
  private key = "";
  private cur?: TrackEntry;
  private now?: Slice;
  private hot?: Slice;
  private zoomed = false;
  private win: [number, number] = [0, 1];
  private clockText = "";

  constructor(private readonly play: (t: TrackEntry) => void) {
    this.el.append(
      this.hint,
      h(
        "div",
        {class: "sun-body"},
        this.wrap,
        h("div", {class: "sun-side"}, this.zoomBtn, this.info, this.list),
      ),
    );
  }

  /** Follows the playing clip; rebuilds only when it is in another file. */
  update(all: TrackEntry[], cur: TrackEntry | undefined, time: number): void {
    const voice = cur?.vox ? cur : undefined;
    this.hint.hidden = !!voice;
    this.wrap.hidden = this.info.hidden = this.list.hidden = this.zoomBtn.hidden = !voice;
    if (!voice) return;
    const key = [voice.origin, voice.vox!.path, all.length].join("|");
    if (key !== this.key) this.build(all, voice, key);
    if (voice !== this.cur) this.follow(voice);
    const t = mmss(time) + " / " + mmss(voice.duration);
    if (t !== this.clockText) this.clock.text((this.clockText = t));
  }

  private build(all: TrackEntry[], cur: TrackEntry, key: string): void {
    this.key = key;
    this.layout = buildLayout(all, cur);
    this.cur = this.now = this.hot = undefined;
    this.list.replaceChildren(
      ...this.layout!.slices.map((s) => {
        const row = h(
          "div",
          {class: "sun-row", onclick: () => this.play(s.tracks[0])},
          h("code", {}, span(s)),
          h("i", {style: "background:" + this.color(s, 2)}),
          h("span", {}, s.tracks[0].part?.name ?? s.tracks[0].name),
          h("b", {}, setOf(s)),
        );
        row.onpointerenter = () => this.setHot(s);
        row.onpointerleave = () => this.setHot(undefined);
        (row as HTMLElement & {slice?: Slice}).slice = s;
        return row;
      }),
    );
  }

  private follow(cur: TrackEntry): void {
    const l = this.layout!;
    this.cur = cur;
    this.now = sliceOf(l, cur);
    if (this.zoomed && this.now) this.win = around(l, this.now, NEAR);
    this.draw();
    const row = [...this.list.children].find(
      (r) => (r as HTMLElement & {slice?: Slice}).slice === this.now,
    ) as HTMLElement | undefined;
    if (row) this.list.scrollTop = row.offsetTop - this.list.offsetTop - this.list.clientHeight / 2;
  }

  private setZoom(z: boolean): void {
    this.zoomed = z;
    if (this.cur) this.follow(this.cur);
  }

  private setHot(s: Slice | undefined): void {
    this.hot = s;
    this.paint();
    this.showInfo();
  }

  private color(s: Slice, ring: number): string {
    const l = this.layout!;
    const hue = (l.sets.indexOf(setOf(s)) * 47 + 205) % 360;
    if (ring === 0) return `hsl(${hue} 55% 42%)`;
    if (ring === 1) return `hsl(${hue} 45% ${30 + (hash(callOf(s)) % 5) * 7}%)`;
    return `hsl(${hue} 60% ${l.slices.indexOf(s) % 2 ? 55 : 63}%)`;
  }

  private draw(): void {
    const l = this.layout!;
    if (!this.zoomed) this.win = [0, l.sectors];
    const [w0, w1] = this.win;
    const ang = (x: number): number => ((Math.min(Math.max(x, w0), w1) - w0) / (w1 - w0)) * TAU;
    const inWin = l.slices.filter((s) => s.end > w0 && s.at < w1);
    const data: Arc[] = inWin.flatMap((s) =>
      RINGS.map((_, ring) => ({s, ring, a0: ang(s.at), a1: ang(s.end)})),
    );
    const gen = arc<Arc>()
      .startAngle((d) => d.a0)
      .endAngle((d) => d.a1)
      .innerRadius((d) => RINGS[d.ring][0])
      .outerRadius((d) => RINGS[d.ring][1] - 1);
    this.arcs
      .selectAll<SVGPathElement, Arc>("path")
      .data(data)
      .join("path")
      .attr("d", (d) => gen(d))
      .attr("fill", (d) => this.color(d.s, d.ring))
      .on("click", (_, d) => this.play(d.s.tracks[0]))
      .on("pointerenter", (_, d) => this.setHot(d.s))
      .on("pointerleave", () => this.setHot(undefined));
    const marks = Array.from({length: 8}, (_, i) => w0 + ((w1 - w0) * i) / 8);
    this.ticks
      .selectAll<SVGTextElement, number>("text")
      .data(marks)
      .join("text")
      .attr("x", (m) => Math.sin(ang(m)) * 216)
      .attr("y", (m) => -Math.cos(ang(m)) * 216 + 4)
      .attr("text-anchor", (m) =>
        Math.sin(ang(m)) > 0.2 ? "start" : Math.sin(ang(m)) < -0.2 ? "end" : "middle",
      )
      .text((m) => Math.round(m));
    this.zoomBtn.textContent = this.zoomed ? "Show whole file" : "Zoom to the playing clip";
    this.paint();
    this.showInfo();
  }

  /** Lights the playing clip, and dims the rest while the pointer is on one. */
  private paint(): void {
    const {now, hot} = this;
    this.arcs
      .selectAll<SVGPathElement, Arc>("path")
      .classed("on", (d) => d.s === now)
      .classed("dim", (d) => !!hot && d.s !== hot);
    for (const r of this.list.children as Iterable<HTMLElement & {slice?: Slice}>) {
      r.classList.toggle("on", r.slice === now);
      r.classList.toggle("hot", !!hot && r.slice === hot);
    }
  }

  private showInfo(): void {
    const l = this.layout!;
    const s = this.hot ?? this.now;
    if (!s) return void this.info.replaceChildren();
    const t = s.tracks[0];
    const [lo, hi] = [l.lba + s.at, l.lba + s.end];
    const also = s.tracks.slice(1).map((x) => (x.part?.set ?? "") + " " + (x.part?.call ?? ""));
    this.info.replaceChildren(
      h("strong", {}, t.part?.name ?? t.name),
      h("div", {}, `${l.path} sectors ${span(s)} (${s.end - s.at}), disc lba ${lo}–${hi}`),
      h(
        "div",
        {class: "dim"},
        [setOf(s), callOf(s)].filter(Boolean).join(" › ") + " · " + mmss(t.duration),
      ),
      ...(also.length > 0 ? [h("div", {class: "dim"}, "also in: " + also.join("; "))] : []),
      ...(t.subtitle
        ? t.subtitle
            .split("\n")
            .slice(0, 3)
            .map((x) => h("div", {}, x))
        : []),
    );
  }
}
