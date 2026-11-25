import type { Timeline } from '../player/timeline';
import { chColor, fit, h, isBlack, noteName } from './dom';

const GUTTER = 34;
const OVERVIEW = 30;

/** Scrolling piano roll of the whole song plus a clickable overview strip for seeking. */
export class PianoRoll {
  readonly el = h('canvas', { class: 'roll' });
  private tl: Timeline | null = null;
  private overview: HTMLCanvasElement | null = null;
  private overviewW = 0;
  windowSec = 10;
  mute = 0;
  onSeek: (sec: number) => void = () => {};

  constructor() {
    this.el.addEventListener('pointerdown', (e) => {
      const r = this.el.getBoundingClientRect();
      const y = e.clientY - r.top;
      if (!this.tl || y < r.height - OVERVIEW) return;
      const frac = (e.clientX - r.left - GUTTER) / (r.width - GUTTER);
      this.onSeek(Math.max(0, Math.min(1, frac)) * this.tl.duration);
    });
    this.el.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.windowSec = Math.max(2, Math.min(60, this.windowSec * (e.deltaY > 0 ? 1.15 : 1 / 1.15)));
      },
      { passive: false },
    );
  }

  setTimeline(tl: Timeline | null): void {
    this.tl = tl;
    this.overview = null;
  }

  private buildOverview(w: number): HTMLCanvasElement {
    const cv = document.createElement('canvas');
    const tl = this.tl as Timeline;
    cv.width = Math.max(1, Math.round(w));
    cv.height = OVERVIEW;
    const ctx = cv.getContext('2d') as CanvasRenderingContext2D;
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

  draw(time: number): void {
    const ctx = fit(this.el);
    const W = this.el.clientWidth;
    const H = this.el.clientHeight;
    ctx.fillStyle = '#0d1117';
    ctx.fillRect(0, 0, W, H);
    const tl = this.tl;
    if (!tl) {
      ctx.fillStyle = '#4b5563';
      ctx.font = '13px system-ui, sans-serif';
      ctx.fillText('Piano roll — select a song', GUTTER + 12, 24);
      return;
    }
    const lo = Math.max(0, tl.minNote - 2);
    const hi = Math.min(127, tl.maxNote + 2);
    const rollH = H - OVERVIEW;
    const rowH = rollH / (hi - lo + 1);
    const pps = (W - GUTTER) / this.windowSec;
    const t0 = time - this.windowSec * 0.25;
    const t1 = t0 + this.windowSec;
    ctx.font = '10px ui-monospace, Menlo, monospace';
    for (let n = lo; n <= hi; n++) {
      const y = (hi - n) * rowH;
      if (isBlack(n)) {
        ctx.fillStyle = '#10151c';
        ctx.fillRect(GUTTER, y, W - GUTTER, rowH);
      }
      if (n % 12 === 0) {
        ctx.fillStyle = '#273040';
        ctx.fillRect(GUTTER, y + rowH - 1, W - GUTTER, 1);
        if (rowH * 12 > 24) {
          ctx.fillStyle = '#6b7280';
          ctx.fillText(noteName(n), 4, y + rowH - 1);
        }
      }
    }
    ctx.fillStyle = '#1b2230';
    for (let s = Math.ceil(t0); s < t1; s++) ctx.fillRect(GUTTER + (s - t0) * pps, 0, 1, rollH);
    for (const n of tl.notes) {
      if (n.t1 < t0 || n.t0 > t1) continue;
      const x = GUTTER + (n.t0 - t0) * pps;
      const w = Math.max(2, (n.t1 - n.t0) * pps - 1);
      const y = (hi - n.note) * rowH;
      const on = n.t0 <= time && time < n.t1;
      const muted = (this.mute >> n.ch) & 1;
      ctx.globalAlpha = muted ? 0.12 : on ? 1 : 0.35 + (0.4 * n.vel) / 127;
      ctx.fillStyle = chColor(n.ch);
      ctx.fillRect(Math.max(GUTTER, x), y + 0.5, w - Math.max(0, GUTTER - x), Math.max(1.5, rowH - 1));
      if (on && !muted) {
        ctx.strokeStyle = '#fff';
        ctx.strokeRect(Math.max(GUTTER, x) + 0.5, y + 0.5, w - 1, Math.max(1.5, rowH - 1));
      }
    }
    ctx.globalAlpha = 1;
    const px = GUTTER + (time - t0) * pps;
    ctx.fillStyle = '#e6edf3';
    ctx.fillRect(px, 0, 1.5, rollH);
    ctx.fillStyle = '#0a0d12';
    ctx.fillRect(0, rollH, W, OVERVIEW);
    const ow = W - GUTTER;
    if (!this.overview || this.overviewW !== ow) {
      this.overview = this.buildOverview(ow);
      this.overviewW = ow;
    }
    ctx.drawImage(this.overview, GUTTER, rollH, ow, OVERVIEW);
    const dur = Math.max(0.001, tl.duration);
    if (tl.fadeAt >= 0) {
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      ctx.fillRect(GUTTER + (tl.fadeAt / dur) * ow, rollH, ow - (tl.fadeAt / dur) * ow, OVERVIEW);
    }
    ctx.fillStyle = 'rgba(122,162,247,0.25)';
    ctx.fillRect(GUTTER + (t0 / dur) * ow, rollH, (this.windowSec / dur) * ow, OVERVIEW);
    ctx.fillStyle = '#7aa2f7';
    ctx.fillRect(GUTTER + (time / dur) * ow, rollH, 2, OVERVIEW);
  }
}
