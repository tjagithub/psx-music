import {fit, h} from "./dom";

/** Scroll speed in CSS pixels per second: a wide window shows about 20 s. */
const PX_PER_SEC = 60;
const MIN_HZ = 20;
const AXIS = 40;
const GAP = 8;
const TICKS: [number, string][] = [
  [50, "50"],
  [100, "100"],
  [200, "200"],
  [500, "500"],
  [1000, "1k"],
  [2000, "2k"],
  [5000, "5k"],
  [10000, "10k"],
  [20000, "20k"],
];
const STORE = "psx-music.spec-stereo";

/** Analysers on the audio output: both channels mixed, and each on its own. */
export interface Taps {
  mix: AnalyserNode;
  left: AnalyserNode;
  right: AnalyserNode;
}

/** One picture: an analyser's spectrum over time, newest at the right. */
class Lane {
  readonly img = document.createElement("canvas");
  private an: AnalyserNode | null = null;
  private bins = new Uint8Array(0);
  /** Per image row, top first: the first and last FFT bin it covers. */
  private rows = new Int32Array(0);

  /** Starts a blank picture when the size or the analyser changes. */
  use(an: AnalyserNode, pw: number, ph: number): void {
    if (this.an === an && this.img.width === pw && this.img.height === ph) return;
    this.an = an;
    this.img.width = pw;
    this.img.height = ph;
    const n = an.frequencyBinCount;
    this.bins = new Uint8Array(n);
    const top = an.context.sampleRate / 2;
    const at = (y: number) => MIN_HZ * (top / MIN_HZ) ** (1 - y / ph);
    this.rows = new Int32Array(ph * 2);
    for (let r = 0; r < ph; r++) {
      const lo = Math.min(n - 1, Math.floor((at(r + 1) / top) * n));
      this.rows[r * 2] = lo;
      this.rows[r * 2 + 1] = Math.max(lo, Math.min(n - 1, Math.floor((at(r) / top) * n)));
    }
    const ictx = this.img.getContext("2d") as CanvasRenderingContext2D;
    ictx.fillStyle = "#000";
    ictx.fillRect(0, 0, pw, ph);
  }

  /** Shifts the picture left by n columns and paints the current spectrum into them. */
  push(n: number, lut: Uint32Array): void {
    if (!this.an) return;
    this.an.getByteFrequencyData(this.bins);
    const ph = this.img.height;
    const col = new ImageData(n, ph);
    const px = new Uint32Array(col.data.buffer);
    for (let r = 0; r < ph; r++) {
      let v = 0;
      for (let b = this.rows[r * 2]; b <= this.rows[r * 2 + 1]; b++) v = Math.max(v, this.bins[b]);
      px.fill(lut[v], r * n, r * n + n);
    }
    const ictx = this.img.getContext("2d") as CanvasRenderingContext2D;
    ictx.drawImage(this.img, -n, 0);
    ictx.putImageData(col, this.img.width - n, 0);
  }
}

/**
 * A scrolling spectrogram of whatever is playing on a log frequency axis: mixed, or left above
 * right.
 */
export class Spectrogram {
  private readonly canvas = h("canvas", {class: "roll spec"});
  private readonly toggle = h("input", {type: "checkbox"});
  readonly el = h(
    "div",
    {class: "spec-wrap"},
    this.canvas,
    h("label", {class: "spec-stereo"}, this.toggle, "Stereo"),
  );
  private readonly lanes = [new Lane(), new Lane()];
  private readonly lut = palette();
  private last = 0;
  private carry = 0;

  constructor() {
    this.toggle.checked = localStorage.getItem(STORE) === "1";
    this.toggle.onchange = () => localStorage.setItem(STORE, this.toggle.checked ? "1" : "0");
  }

  draw(taps: Taps | null, playing: boolean): void {
    const ctx = fit(this.canvas);
    const W = this.canvas.clientWidth;
    const H = this.canvas.clientHeight;
    ctx.fillStyle = "#0d1117";
    ctx.fillRect(0, 0, W, H);
    ctx.font = "11px system-ui, sans-serif";
    ctx.fillStyle = "#4b5563";
    if (!taps) return void ctx.fillText("Play something to see its spectrum", AXIS + 10, 16);
    const stereo = this.toggle.checked;
    const sources = stereo ? [taps.left, taps.right] : [taps.mix];
    const lh = (H - GAP * (sources.length - 1)) / sources.length;
    const dpr = window.devicePixelRatio || 1;
    const pw = Math.max(1, Math.round((W - AXIS) * dpr));
    const ph = Math.max(1, Math.round(lh * dpr));
    for (let i = 0; i < sources.length; i++) this.lanes[i].use(sources[i], pw, ph);
    const n = this.advance(playing, dpr, pw);
    const top = taps.mix.context.sampleRate / 2;
    for (let i = 0; i < sources.length; i++) {
      const lane = this.lanes[i];
      if (n) lane.push(n, this.lut);
      const y0 = i * (lh + GAP);
      ctx.drawImage(lane.img, AXIS, y0, W - AXIS, lh);
      this.axis(ctx, top, y0, lh, W);
      if (stereo) {
        ctx.fillStyle = "#e6edf3";
        ctx.fillText(i ? "R" : "L", AXIS + 8, y0 + 16);
      }
    }
  }

  /** Columns to add for the time since the last frame; none while paused. */
  private advance(playing: boolean, dpr: number, pw: number): number {
    const now = performance.now();
    const dt = Math.min(0.25, (now - this.last) / 1000);
    this.last = now;
    if (!playing) {
      this.carry = 0;
      return 0;
    }
    this.carry += dt * PX_PER_SEC * dpr;
    const n = Math.min(pw, Math.floor(this.carry));
    this.carry -= n;
    return n;
  }

  private axis(
    ctx: CanvasRenderingContext2D,
    top: number,
    y0: number,
    lh: number,
    W: number,
  ): void {
    ctx.textAlign = "right";
    for (const [f, label] of TICKS) {
      if (f >= top) break;
      const y = y0 + lh * (1 - Math.log(f / MIN_HZ) / Math.log(top / MIN_HZ));
      ctx.fillStyle = "rgba(230, 237, 243, 0.12)";
      ctx.fillRect(AXIS, Math.round(y), W - AXIS, 1);
      ctx.fillStyle = "#6b7280";
      ctx.fillText(label, AXIS - 6, y + 4);
    }
    ctx.textAlign = "left";
  }
}

/** Black through purple, red and yellow to white, as RGBA words (little-endian). */
function palette(): Uint32Array {
  const stops: [number, number, number, number][] = [
    [0, 0, 0, 0],
    [0.2, 40, 10, 80],
    [0.4, 140, 25, 120],
    [0.6, 225, 50, 45],
    [0.78, 255, 150, 25],
    [0.92, 255, 235, 80],
    [1, 255, 255, 255],
  ];
  const out = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let k = 1;
    while (stops[k][0] < t) k++;
    const [t0, r0, g0, b0] = stops[k - 1];
    const [t1, r1, g1, b1] = stops[k];
    const u = (t - t0) / (t1 - t0 || 1);
    const c = (a: number, b: number) => Math.round(a + (b - a) * u);
    out[i] = ((255 << 24) | (c(b0, b1) << 16) | (c(g0, g1) << 8) | c(r0, r1)) >>> 0;
  }
  return out;
}
