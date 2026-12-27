import {effect} from "@preact/signals-core";
import {Envelope, OFF, SUSTAIN} from "@psx/spu/envelope";
import {REVERB_PRESETS} from "@psx/spu/presets";
import {driverGaps, type Effect} from "../library/drivers";
import {rackPlan} from "../player/rack-plan";
import type {LfoKind, RackLfo, RackPlan, RackSnapshot, UnitId} from "../player/types";
import {chColor, fit, h} from "./dom";
import type {Session} from "./session";

type Runs = "SPU hardware" | "Driver software";
const UNITS: Record<UnitId, [name: string, runs: Runs]> = {
  reverb: ["Reverb", "SPU hardware"],
  env: ["Envelopes (ADSR)", "SPU hardware"],
  vib: ["Vibrato", "Driver software"],
  trem: ["Tremolo", "Driver software"],
  pan: ["Auto-pan", "Driver software"],
  rdm: ["Random pitch", "Driver software"],
  slide: ["Pitch slide", "Driver software"],
  legato: ["Legato", "Driver software"],
};
const RATE = 44100;
/** Longest stretch drawn for one envelope phase. */
const PHASE_CAP = 2 * RATE;

/** The level an ADSR takes over a short note: up to sustain, half a second held, then release. */
function envCurve(adsr1: number, adsr2: number): number[] {
  const env = new Envelope();
  env.setAdsr(adsr1, adsr2);
  env.keyOn();
  const out: number[] = [];
  let t = 0;
  const tick = (): void => {
    env.tick();
    if (t++ % 441 === 0) out.push(env.level / 32767);
  };
  while (env.phase < SUSTAIN && t < PHASE_CAP) tick();
  for (let i = 0; i < RATE / 2; i++) tick();
  env.keyOff();
  const end = t + PHASE_CAP;
  while (env.phase !== OFF && t < end) tick();
  return out;
}

function line(
  cv: HTMLCanvasElement,
  pts: ArrayLike<number>,
  y: (v: number, hh: number) => number,
): CanvasRenderingContext2D {
  const ctx = fit(cv);
  const [w, hh] = [cv.clientWidth, cv.clientHeight];
  ctx.clearRect(0, 0, w, hh);
  ctx.strokeStyle = "#8590a0";
  ctx.beginPath();
  for (let i = 0; i < pts.length; i++) {
    const x = (i / Math.max(1, pts.length - 1)) * w;
    if (i) ctx.lineTo(x, y(pts[i], hh));
    else ctx.moveTo(x, y(pts[i], hh));
  }
  ctx.stroke();
  return ctx;
}

const lfoY = (v: number, hh: number): number => hh / 2 - v * (hh / 2 - 4);
const envY = (v: number, hh: number): number => hh - 2 - v * (hh - 4);

function card(name: string, runs: Runs, body: HTMLElement): HTMLElement {
  const badge = h("span", {class: runs === "SPU hardware" ? "badge hw" : "badge"}, runs);
  return h("div", {class: "unit"}, h("header", {}, h("h3", {}, name), badge), body);
}

const STATUS = {partial: "Partly implemented", missing: "Not implemented", unknown: "Unknown"};

const gapNote = (e: Effect): HTMLElement[] => [
  h(
    "b",
    {class: e.status === "missing" ? "missing" : "partial"},
    STATUS[e.status as keyof typeof STATUS],
  ),
  h("div", {class: "dim"}, e.note ?? ""),
];

const gapCard = (e: Effect): HTMLElement =>
  card(
    e.name,
    e.runs === "spu" ? "SPU hardware" : "Driver software",
    h("div", {class: "unit-body"}, ...gapNote(e)),
  );

/** A channel's light: dim until lit. */
const lamp = (ch: number): HTMLElement =>
  h("span", {class: "lamp off", style: "--c:" + chColor(ch)}, ch + 1);

const light = (el: Element, on: boolean): void => {
  el.classList.toggle("off", !on);
};
const say = (el: Element, text: string): void => {
  if (el.textContent !== text) el.textContent = text;
};

type Paint = (s: RackSnapshot) => void;

/** Runs draw only when the key or the canvas width changes. */
function onChange(cv: HTMLCanvasElement): (key: string, draw: () => void) => void {
  let last = "";
  return (key, draw) => {
    const next = key + "@" + cv.clientWidth;
    if (next === last) return;
    last = next;
    draw();
  };
}

function reverbRows(channels: number[]): [Node[], Paint] {
  const text = h("div");
  const lamps = channels.map(lamp);
  const paint: Paint = ({reverb: r}) => {
    const name = REVERB_PRESETS[r.preset]?.name ?? "Off";
    say(text, name + " · depth " + Math.round((r.depth / 0x7fff) * 100) + "% · sends: " + r.mode);
    lamps.forEach((l, i) => light(l, r.channels.includes(channels[i])));
  };
  return [[text, ...lamps], paint];
}

function slideRows(channels: number[]): [Node[], Paint] {
  const lamps = channels.map(lamp);
  return [lamps, (s) => lamps.forEach((l, i) => light(l, s.slides.includes(channels[i])))];
}

function legatoRows(channels: number[]): [Node[], Paint] {
  const rows = channels.map((ch) => ({ch, lamp: lamp(ch), count: h("small")}));
  const paint: Paint = (s) => {
    for (const r of rows) {
      light(r.lamp, s.slurs[r.ch] > 0);
      say(r.count, " " + s.slurs[r.ch] + " slurs ");
    }
  };
  return [rows.map((r) => h("span", {}, r.lamp, r.count)), paint];
}

function depthText(kind: LfoKind, depth: number): string {
  const n = Math.abs(depth).toFixed(0);
  return "±" + n + (kind === "trem" ? "%" : kind === "pan" ? " pan" : " cents");
}

/** One channel's LFO: its lamp, wave and dot; the last values stay while it is idle. */
function lfoRow(kind: LfoKind, ch: number, tickHz: number): [Node, Paint] {
  const cv = h("canvas");
  const mark = lamp(ch);
  const text = h("small", {}, "not played yet");
  const redraw = onChange(cv);
  let wave: Float32Array | null = null;
  const draw = (l: RackLfo | undefined): void => {
    if (!wave) return;
    const ctx = line(cv, wave, lfoY);
    if (!l) return;
    const at = l.waiting ? 0 : l.phase;
    ctx.fillStyle = l.waiting ? "#8590a0" : chColor(ch);
    ctx.beginPath();
    ctx.arc(
      at * cv.clientWidth,
      lfoY(wave[Math.floor(at * wave.length) % wave.length], cv.clientHeight),
      3,
      0,
      7,
    );
    ctx.fill();
  };
  const paint: Paint = (s) => {
    const l = s.lfos.find((x) => x.kind === kind && x.ch === ch);
    light(mark, !!l);
    if (l) {
      wave = l.wave;
      say(text, (tickHz / l.period).toFixed(1) + " Hz · " + depthText(kind, l.depth));
    }
    const at = l ? (l.waiting ? "wait" : l.phase.toFixed(2)) : "idle";
    redraw(at + (wave ? "" : "-"), () => draw(l));
  };
  return [h("div", {class: "patch"}, cv, h("div", {}, mark, text)), paint];
}

/** One envelope the song uses, with the level of its loudest sounding voice. */
function envRow(env: RackPlan["envs"][number]): [Node, Paint] {
  const cv = h("canvas");
  const lamps = env.channels.map(lamp);
  const regs = [env.adsr1, env.adsr2].map((r) => r.toString(16).padStart(4, "0")).join(" ");
  const curve = envCurve(env.adsr1, env.adsr2);
  const redraw = onChange(cv);
  const paint: Paint = (s) => {
    const live = s.envs.find((e) => e.adsr1 === env.adsr1 && e.adsr2 === env.adsr2);
    lamps.forEach((l, i) => light(l, !!live?.channels.includes(env.channels[i])));
    const level = Math.round((live?.level ?? 0) * 50) / 50;
    redraw(String(level), () => {
      const ctx = line(cv, curve, envY);
      ctx.fillStyle = chColor(env.channels[0]);
      ctx.fillRect(0, cv.clientHeight - 2, level * cv.clientWidth, 2);
    });
  };
  return [
    h("div", {class: "patch"}, cv, h("div", {}, ...lamps, h("small", {class: "dim"}, regs))),
    paint,
  ];
}

/** A read-only rack of the effects the playing song's driver runs, lit live from the engine. */
export class Rack {
  readonly el = h("section", {class: "rack"});
  private paints: Paint[] = [];

  constructor(session: Session) {
    effect(() => {
      const c = session.current.value;
      if (!c?.song) return this.setSong(null);
      const {seq, family} = c.song;
      const plan = rackPlan(seq, c.bank?.bank ?? null);
      this.setSong({plan, gaps: driverGaps(family, seq), tickHz: seq.driverHz ?? 60});
    });
  }

  /** Lays out every card and row once, so playback only lights and repaints them. */
  private setSong(song: {plan: RackPlan; gaps: Effect[]; tickHz: number} | null): void {
    this.paints = [];
    if (!song) {
      this.el.replaceChildren(h("p", {class: "dim"}, "Play a song to see its effects."));
      return;
    }
    const live = song.plan.units.map(({id, channels}) => {
      const rows = this.rows(id, channels, song.plan, song.tickHz);
      const gap = song.gaps.find((e) => e.id === id);
      return card(
        ...UNITS[id],
        h("div", {class: "unit-body"}, ...rows, ...(gap ? gapNote(gap) : [])),
      );
    });
    const shown = new Set<string>(song.plan.units.map((x) => x.id));
    this.el.replaceChildren(...live, ...song.gaps.filter((e) => !shown.has(e.id)).map(gapCard));
  }

  private rows(id: UnitId, channels: number[], plan: RackPlan, tickHz: number): Node[] {
    if (id === "reverb" || id === "slide" || id === "legato") {
      const make = id === "reverb" ? reverbRows : id === "slide" ? slideRows : legatoRows;
      const [nodes, paint] = make(channels);
      this.paints.push(paint);
      return nodes;
    }
    const rows =
      id === "env" ? plan.envs.map(envRow) : channels.map((ch) => lfoRow(id, ch, tickHz));
    this.paints.push(...rows.map((r) => r[1]));
    return rows.map((r) => r[0]);
  }

  update(s: RackSnapshot | undefined): void {
    if (s) for (const paint of this.paints) paint(s);
  }
}
