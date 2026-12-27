import {effect} from "@preact/signals-core";
import {CHANNELS} from "../player/sequencer";
import {CH_STRIDE, type Snapshot, VOICE_STRIDE} from "../player/types";
import {chColor, fit, h, isBlack} from "./dom";
import type {Session} from "./session";

const LO = 24;
const HI = 108;

interface Row {
  el: HTMLElement;
  prog: HTMLElement;
  meter: HTMLElement;
  pan: HTMLElement;
  bend: HTMLElement;
  bendWheel: HTMLElement;
  sus: HTMLElement;
  kb: HTMLCanvasElement;
  m: HTMLButtonElement;
  s: HTMLButtonElement;
}

/**
 * Channel strips (16, or up to 32 for driver formats): program, mute/solo, level, pan, pitch bend,
 * sustain pedal and keys.
 */
export class Channels {
  readonly el = h("div", {class: "channels"});
  private rows: Row[] = [];
  private muteMask = 0;
  private soloMask = 0;
  private used = 0xffff;
  private shown = -1;
  onMute: (mask: number) => void = () => {};

  constructor(session: Session) {
    effect(() => {
      this.used = session.song?.timeline.channels ?? this.used;
    });
    for (let c = 0; c < CHANNELS; c++) {
      const m = h(
        "button",
        {class: "tog", title: "Mute", onclick: () => this.toggle(c, false)},
        "M",
      );
      const s = h(
        "button",
        {class: "tog", title: "Solo", onclick: () => this.toggle(c, true)},
        "S",
      );
      const row: Row = {
        el: h("div", {class: "ch-row", style: "--c:" + chColor(c)}),
        prog: h("span", {class: "ch-prog"}, "—"),
        meter: h("i"),
        pan: h("i"),
        bend: h("i"),
        bendWheel: h("div", {class: "bend", title: "Pitch bend: centre"}),
        sus: h("span", {class: "sus", title: "Sustain pedal"}),
        kb: h("canvas", {class: "kb"}),
        m,
        s,
      };
      row.el.append(
        h("span", {class: "ch-num"}, c + 1),
        row.prog,
        m,
        s,
        h("div", {class: "meter", title: "Level"}, row.meter),
        h("div", {class: "pan", title: "Pan"}, row.pan),
        row.bendWheel,
        row.sus,
        row.kb,
      );
      row.bendWheel.append(row.bend);
      this.rows.push(row);
      this.el.append(row.el);
    }
  }

  get mask(): number {
    return this.soloMask ? ~this.soloMask >>> 0 : this.muteMask;
  }

  private toggle(c: number, solo: boolean): void {
    if (solo) this.soloMask ^= 1 << c;
    else this.muteMask ^= 1 << c;
    this.rows.forEach((r, i) => {
      r.m.classList.toggle("on", ((this.muteMask >> i) & 1) === 1);
      r.s.classList.toggle("on", ((this.soloMask >> i) & 1) === 1);
      r.el.classList.toggle("muted", ((this.mask >> i) & 1) === 1);
    });
    this.onMute(this.mask);
  }

  update(s: Snapshot | null): void {
    const level = new Float32Array(CHANNELS);
    if (this.shown !== this.used) {
      this.shown = this.used;
      this.rows.forEach((r, c) => (r.el.hidden = c >= 16 && !((this.used >>> c) & 1)));
    }
    const keys = new Map<number, number>();
    if (s) {
      for (let k = 0; k < 24; k++) {
        const o = k * VOICE_STRIDE;
        const ch = s.voices[o + 1];
        if (!s.voices[o] || ch < 0 || ch >= CHANNELS) continue;
        const lv = s.voices[o + 3];
        level[ch] += lv * Math.max(s.voices[o + 4], s.voices[o + 5]);
        const key = ch * 128 + s.voices[o + 2];
        keys.set(key, Math.max(keys.get(key) ?? 0, lv));
      }
    }
    this.rows.forEach((r, c) => {
      if (r.el.hidden) return;
      r.el.classList.toggle("unused", !((this.used >>> c) & 1));
      const prog = s ? "P" + s.channels[c * CH_STRIDE] : "—";
      if (r.prog.textContent !== prog) r.prog.textContent = prog;
      const lv = Math.min(1, Math.sqrt(level[c]));
      r.meter.style.transform = "scaleX(" + lv.toFixed(3) + ")";
      const pan = s ? s.channels[c * CH_STRIDE + 3] / 127 : 0.5;
      r.pan.style.left = (pan * 100).toFixed(1) + "%";
      r.sus.classList.toggle("on", !!s && s.channels[c * CH_STRIDE + 5] === 1);
      const bend = s ? s.channels[c * CH_STRIDE + 4] / 8192 : 0;
      const bs = bend.toFixed(2);
      if (r.bend.dataset.v !== bs) {
        r.bend.dataset.v = bs;
        // bar grows from the centre line: up for bend up, down for bend down
        r.bend.style.top = (50 - Math.max(0, bend) * 50).toFixed(1) + "%";
        r.bend.style.height = (Math.abs(bend) * 50).toFixed(1) + "%";
        r.bendWheel.classList.toggle("on", bend !== 0);
        r.bendWheel.title =
          "Pitch bend: "
          + (bend === 0 ? "centre" : (bend > 0 ? "+" : "") + Math.round(bend * 100) + "% of range");
      }
      this.drawKeys(r.kb, c, keys);
    });
  }

  private drawKeys(cv: HTMLCanvasElement, c: number, keys: Map<number, number>): void {
    const ctx = fit(cv);
    const w = cv.clientWidth;
    const hh = cv.clientHeight;
    const kw = w / (HI - LO + 1);
    ctx.clearRect(0, 0, w, hh);
    const col = chColor(c);
    for (let n = LO; n <= HI; n++) {
      const x = (n - LO) * kw;
      const black = isBlack(n);
      ctx.fillStyle = black ? "#1a1f27" : "#2b333f";
      ctx.fillRect(x, 0, Math.max(1, kw - 0.5), hh);
      const lv = keys.get(c * 128 + n);
      if (lv) {
        ctx.globalAlpha = 0.35 + 0.65 * lv;
        ctx.fillStyle = col;
        ctx.fillRect(x, 0, Math.max(1.5, kw - 0.5), hh);
        ctx.globalAlpha = 1;
      }
    }
  }
}
