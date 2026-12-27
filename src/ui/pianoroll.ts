import {effect} from "@preact/signals-core";
import {barsIn} from "@psx/formats/bars";
import type {Meter} from "@psx/formats/meter";
import type {Timeline} from "@psx/formats/timeline";
import type {SongEntry} from "../library/library";
import {chColor, fit, h, isBlack, noteName} from "./dom";
import type {Session} from "./session";

const GUTTER = 34;
const OVERVIEW = 30;
const RULER = 16;

/**
 * Scrolling piano roll of the whole song, a bar ruler on top, and a clickable overview strip for
 * seeking.
 */
/** Bar choices: name, beat length in quarter notes, beats per bar. */
const METERS: [string, number, number][] = [
  ["2/4", 1, 2],
  ["3/4", 1, 3],
  ["4/4", 1, 4],
  ["3/8", 0.5, 3],
  ["6/8", 1.5, 2],
  ["12/8", 1.5, 4],
  ["5/8", 0.5, 5],
  ["7/8", 0.5, 7],
  ["11/8", 0.5, 11],
];

const quarter = (m: Meter): number => (m.beat * m.note) / 4;

type GridLine = {t: number; bar: number; beat: number};

/** One beat line and its ruler tick; every is the bar numbering step. */
function drawBeat(
  ctx: CanvasRenderingContext2D,
  g: GridLine,
  x: number,
  every: number,
  rollH: number,
): void {
  const down = g.beat === 0;
  ctx.fillStyle = down ? "#2a3445" : "#161c26";
  ctx.fillRect(x, RULER, 1, rollH);
  ctx.fillStyle = down ? "#6b7280" : "#3a4352";
  ctx.fillRect(x, down ? 0 : RULER - 5, 1, down ? RULER : 4);
  if (down && g.bar >= 1 && (g.bar - 1) % every === 0)
    ctx.fillText(String(g.bar), x + 3, RULER - 4);
}

/** Names a song across sessions, for settings kept per song. */
const songKey = (s: SongEntry): string => [s.origin, s.offset, s.part?.name ?? ""].join("|");

export class PianoRoll {
  private readonly cv = h("canvas", {class: "roll"});
  private readonly meterSel = h("select", {
    class: "roll-meter",
    hidden: true,
    title: "Bars. Click a beat on the ruler to make it a downbeat.",
  });
  readonly el = h("div", {class: "roll-wrap"}, this.cv, this.meterSel);
  private key = "";
  private auto: Meter | null = null;
  private meter: Meter | null = null;
  private grid: {t: number; bar: number; beat: number}[] = [];
  private tl: Timeline | null = null;
  private overview: HTMLCanvasElement | null = null;
  private overviewW = 0;
  windowSec = 10;
  mute = 0;
  onSeek: (sec: number) => void = () => {};

  /** The bar grid shown now: the guess, or what was picked. */
  get bars(): Meter | null {
    return this.meter;
  }

  constructor(session: Session) {
    effect(() => {
      void session.retimed.value;
      const {song} = session;
      if (song) this.setTimeline(song.timeline, songKey(song));
    });
    this.meterSel.addEventListener("change", () => this.pickMeter(this.meterSel.value));
    this.cv.addEventListener("pointerdown", (e) => {
      const r = this.cv.getBoundingClientRect();
      const y = e.clientY - r.top;
      if (this.tl && y < RULER && e.clientX - r.left > GUTTER)
        return this.setDownbeat(e.clientX - r.left, r.width);
      if (!this.tl || y < r.height - OVERVIEW) return;
      const frac = (e.clientX - r.left - GUTTER) / (r.width - GUTTER);
      this.onSeek(Math.max(0, Math.min(1, frac)) * this.tl.duration);
    });
    this.cv.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        this.windowSec = Math.max(
          2,
          Math.min(60, this.windowSec * (e.deltaY > 0 ? 1.15 : 1 / 1.15)),
        );
      },
      {passive: false},
    );
  }

  /** Key names the song, so a bar setting you choose is kept for it. */
  private setTimeline(tl: Timeline, key: string): void {
    this.tl = tl;
    this.overview = null;
    this.key = key;
    this.auto = tl.meter ?? null;
    let saved: Meter | null = null;
    try {
      saved = key ? JSON.parse(localStorage.getItem("meter:" + key) ?? "null") : null;
    } catch {}
    this.meter = saved ?? this.auto;
    this.rebuild();
  }

  private save(): void {
    if (!this.key) return;
    if (this.meter === this.auto) localStorage.removeItem("meter:" + this.key);
    else localStorage.setItem("meter:" + this.key, JSON.stringify(this.meter));
  }

  private pickMeter(v: string): void {
    const a = this.auto;
    if (!a) return;
    if (v === "auto") this.meter = a;
    else if (v === "off") this.meter = {...a, perBar: 0, sections: undefined};
    else {
      const [, len, n] = METERS[Number(v)];
      this.meter = {
        ...(this.meter ?? a),
        sections: undefined,
        beat: Math.round(quarter(a) * len),
        perBar: n,
        note: len === 1 ? 4 : 8,
        guessed: false,
      };
    }
    this.save();
    this.rebuild();
  }

  /** Makes the beat nearest the click the first beat of a bar. */
  private setDownbeat(x: number, W: number): void {
    const m = this.meter;
    if (!m?.perBar) return;
    const pps = (W - GUTTER) / this.windowSec;
    const t = this.lastT0 + (x - GUTTER) / pps;
    const near = this.grid.reduce(
      (a, g) => (Math.abs(g.t - t) < Math.abs(a.t - t) ? g : a),
      this.grid[0],
    );
    if (!near) return;
    const k = Math.round((this.tickAt(near.t) - m.offset) / m.beat);
    const bar = m.beat * m.perBar;
    this.meter = {
      ...m,
      sections: undefined,
      offset: (((m.offset + k * m.beat) % bar) + bar) % bar,
      guessed: false,
    };
    this.save();
    this.rebuild();
  }

  private tickAt(sec: number): number {
    const map = this.tl?.tempoMap ?? [];
    let i = 0;
    while (i + 1 < map.length && map[i + 1].t <= sec) i++;
    const s = map[i];
    return s ? s.tick + (sec - s.t) / s.spt : 0;
  }

  /** Beat times from the meter and the tempo map; beats before the first downbeat form bar 0. */
  private rebuild(): void {
    this.grid = [];
    const tl = this.tl;
    const m = this.meter;
    this.fillMeterSel(m);
    this.meterSel.hidden = !tl;
    if (!tl || !m || !m.perBar || m.beat <= 0) return;
    if (m.sections) return this.ownBars(tl, m);
    const map = tl.tempoMap;
    let i = 0;
    for (let k = -Math.floor(m.offset / m.beat); this.grid.length < 50_000; k++) {
      const tick = m.offset + k * m.beat;
      if (tick > tl.ticks) break;
      while (i + 1 < map.length && map[i + 1].tick <= tick) i++;
      const t = map[i].t + (tick - map[i].tick) * map[i].spt;
      if (t > tl.duration) break;
      this.grid.push({
        t,
        bar: Math.floor(k / m.perBar) + 1,
        beat: ((k % m.perBar) + m.perBar) % m.perBar,
      });
    }
  }

  /** The grid of a song that names its bar lengths: each section's bars, cut where the next starts. */
  private ownBars(tl: Timeline, m: Meter): void {
    const res = quarter(m);
    const map = tl.tempoMap;
    let i = 0;
    m.sections?.forEach((s, n, all) => {
      const end = all[n + 1]?.tick ?? tl.ticks;
      const step = s.len % res ? res / 2 : res;
      const bars = barsIn(s.tick, s.len, end, res);
      for (let k = 0; k < bars; k++)
        for (let b = 0; b * step < s.len && this.grid.length < 50_000; b++) {
          const tick = s.tick + k * s.len + b * step;
          if (tick >= end - res / 8) break;
          while (i + 1 < map.length && map[i + 1].tick <= tick) i++;
          const t = map[i].t + (tick - map[i].tick) * map[i].spt;
          this.grid.push({t, bar: s.bar + k, beat: b});
        }
    });
  }

  /** The METERS entry a picked grid matches, or -1. */
  private pickedMeter(m: Meter | null): number {
    if (!m || m === this.auto) return -1;
    const q = this.auto ? quarter(this.auto) : 1;
    return METERS.findIndex(
      ([, len, n]) => n === m.perBar && Math.abs(m.beat - Math.round(q * len)) < 1,
    );
  }

  private fillMeterSel(m: Meter | null): void {
    const cur = this.pickedMeter(m);
    const mixed = new Set(this.auto?.sections?.map((s) => s.len)).size > 1 ? ", changes" : "";
    const autoName = this.auto ? this.auto.perBar + "/" + this.auto.note + mixed : "";
    this.meterSel.replaceChildren(
      h(
        "option",
        {value: "auto", selected: m === this.auto},
        autoName + (this.auto?.guessed ? " (guess)" : " (file)"),
      ),
      ...METERS.map(([name], i) => h("option", {value: String(i), selected: cur === i}, name)),
      h("option", {value: "off", selected: m !== null && m.perBar === 0}, "no bars"),
    );
    if (m && m !== this.auto && m.perBar && cur < 0) this.meterSel.value = "auto";
  }

  private buildOverview(w: number): HTMLCanvasElement {
    const cv = document.createElement("canvas");
    const tl = this.tl as Timeline;
    cv.width = Math.max(1, Math.round(w));
    cv.height = OVERVIEW;
    const ctx = cv.getContext("2d") as CanvasRenderingContext2D;
    const span = Math.max(1, tl.maxNote - tl.minNote + 1);
    const dur = Math.max(0.001, tl.duration);
    for (const n of tl.notes) {
      ctx.fillStyle = chColor(n.ch);
      const x = (n.t0 / dur) * w;
      const y = OVERVIEW - 3 - ((n.note - tl.minNote) / span) * (OVERVIEW - 6);
      ctx.fillRect(x, y, Math.max(1, ((n.t1 - n.t0) / dur) * w), 1.5);
    }
    return cv;
  }

  private lastT0 = 0;

  draw(time: number): void {
    const ctx = fit(this.cv);
    const W = this.cv.clientWidth;
    const H = this.cv.clientHeight;
    ctx.fillStyle = "#0d1117";
    ctx.fillRect(0, 0, W, H);
    const tl = this.tl;
    if (!tl) {
      ctx.fillStyle = "#4b5563";
      ctx.font = "13px system-ui, sans-serif";
      ctx.fillText("Piano roll — select a song", GUTTER + 12, 24);
      return;
    }
    const lo = Math.max(0, tl.minNote - 2);
    const hi = Math.min(127, tl.maxNote + 2);
    const rollH = H - OVERVIEW - RULER;
    const rowH = rollH / (hi - lo + 1);
    const pps = (W - GUTTER) / this.windowSec;
    const t0 = time - this.windowSec * 0.25;
    const t1 = t0 + this.windowSec;
    this.lastT0 = t0;
    this.drawKeys(ctx, lo, hi, rowH, W);
    this.drawGrid(ctx, tl, t0, t1, pps, W, rollH);
    this.drawNotes(ctx, tl, time, t0, t1, pps, hi, rowH);
    const px = GUTTER + (time - t0) * pps;
    ctx.fillStyle = "#e6edf3";
    ctx.fillRect(px, 0, 1.5, RULER + rollH);
    this.drawStrip(ctx, tl, time, t0, W, rollH);
  }

  /** Shades the black-key rows and labels each C. */
  private drawKeys(
    ctx: CanvasRenderingContext2D,
    lo: number,
    hi: number,
    rowH: number,
    W: number,
  ): void {
    ctx.font = "10px ui-monospace, Menlo, monospace";
    for (let n = lo; n <= hi; n++) {
      const y = RULER + (hi - n) * rowH;
      if (isBlack(n)) {
        ctx.fillStyle = "#10151c";
        ctx.fillRect(GUTTER, y, W - GUTTER, rowH);
      }
      if (n % 12 === 0) {
        ctx.fillStyle = "#273040";
        ctx.fillRect(GUTTER, y + rowH - 1, W - GUTTER, 1);
        if (rowH * 12 > 24) {
          ctx.fillStyle = "#6b7280";
          ctx.fillText(noteName(n), 4, y + rowH - 1);
        }
      }
    }
  }

  private drawNotes(
    ctx: CanvasRenderingContext2D,
    tl: Timeline,
    time: number,
    t0: number,
    t1: number,
    pps: number,
    hi: number,
    rowH: number,
  ): void {
    for (const n of tl.notes) {
      if (n.t1 < t0 || n.t0 > t1) continue;
      const x = GUTTER + (n.t0 - t0) * pps;
      const w = Math.max(2, (n.t1 - n.t0) * pps - 1);
      const y = RULER + (hi - n.note) * rowH;
      const on = n.t0 <= time && time < n.t1;
      const muted = (this.mute >> n.ch) & 1;
      ctx.globalAlpha = muted ? 0.12 : on ? 1 : 0.35 + (0.4 * n.vel) / 127;
      ctx.fillStyle = chColor(n.ch);
      ctx.fillRect(
        Math.max(GUTTER, x),
        y + 0.5,
        w - Math.max(0, GUTTER - x),
        Math.max(1.5, rowH - 1),
      );
      if (on && !muted) {
        ctx.strokeStyle = "#fff";
        ctx.strokeRect(Math.max(GUTTER, x) + 0.5, y + 0.5, w - 1, Math.max(1.5, rowH - 1));
      }
    }
    ctx.globalAlpha = 1;
  }

  /** The overview strip: the whole song, the fade, the visible window and the play position. */
  private drawStrip(
    ctx: CanvasRenderingContext2D,
    tl: Timeline,
    time: number,
    t0: number,
    W: number,
    rollH: number,
  ): void {
    ctx.fillStyle = "#0a0d12";
    ctx.fillRect(0, RULER + rollH, W, OVERVIEW);
    const ow = W - GUTTER;
    if (!this.overview || this.overviewW !== ow) {
      this.overview = this.buildOverview(ow);
      this.overviewW = ow;
    }
    const oy = RULER + rollH;
    ctx.drawImage(this.overview, GUTTER, oy, ow, OVERVIEW);
    const dur = Math.max(0.001, tl.duration);
    if (tl.fadeAt >= 0) {
      ctx.fillStyle = "rgba(255,255,255,0.06)";
      ctx.fillRect(GUTTER + (tl.fadeAt / dur) * ow, oy, ow - (tl.fadeAt / dur) * ow, OVERVIEW);
    }
    ctx.fillStyle = "rgba(122,162,247,0.25)";
    ctx.fillRect(GUTTER + (t0 / dur) * ow, oy, (this.windowSec / dur) * ow, OVERVIEW);
    ctx.fillStyle = "#7aa2f7";
    ctx.fillRect(GUTTER + (time / dur) * ow, oy, 2, OVERVIEW);
  }

  /**
   * Ruler with bar numbers along the top, and bar/beat lines through the roll (seconds if there is
   * no grid).
   */
  private drawGrid(
    ctx: CanvasRenderingContext2D,
    tl: Timeline,
    t0: number,
    t1: number,
    pps: number,
    W: number,
    rollH: number,
  ): void {
    ctx.fillStyle = "#0a0d12";
    ctx.fillRect(GUTTER, 0, W - GUTTER, RULER);
    ctx.fillStyle = "#273040";
    ctx.fillRect(GUTTER, RULER - 1, W - GUTTER, 1);
    if (this.grid.length === 0) {
      ctx.fillStyle = "#1b2230";
      for (let s = Math.ceil(t0); s < t1; s++)
        ctx.fillRect(GUTTER + (s - t0) * pps, RULER, 1, rollH);
      return;
    }
    this.drawBars(ctx, tl, t0, t1, pps, rollH);
  }

  private drawBars(
    ctx: CanvasRenderingContext2D,
    tl: Timeline,
    t0: number,
    t1: number,
    pps: number,
    rollH: number,
  ): void {
    // label every bar unless bars are packed tighter than the labels
    const downs = this.grid.filter((g) => g.beat === 0);
    const barW = (downs.length > 1 ? downs[1].t - downs[0].t : tl.duration) * pps;
    const every = barW >= 28 ? 1 : 2 ** Math.ceil(Math.log2(28 / Math.max(1, barW)));
    ctx.font = "10px ui-monospace, Menlo, monospace";
    for (const g of this.grid) {
      if (g.t < t0 || g.t > t1) continue;
      drawBeat(ctx, g, GUTTER + (g.t - t0) * pps, every, rollH);
    }
  }
}
