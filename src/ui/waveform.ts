import {fit, fmtTime, h} from "./dom";

const BUCKETS = 1600;

/** Left and right channel envelopes of a CD audio track, with a playhead; click to seek. */
export class Waveform {
  readonly el = h("canvas", {class: "roll wave"});
  /** Per bucket and channel: min, max, rms. */
  private peaks: Float32Array | null = null;
  private duration = 0;
  private label = "";
  onSeek: (sec: number) => void = () => {};

  constructor() {
    this.el.addEventListener("pointerdown", (e) => {
      const r = this.el.getBoundingClientRect();
      if (this.duration)
        this.onSeek(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * this.duration);
    });
  }

  /** Pcm: 16-bit little-endian stereo; null while it loads. */
  set(pcm: Uint8Array | null, duration: number, label: string): void {
    this.duration = duration;
    this.label = label;
    this.peaks = pcm ? envelope(pcm) : null;
  }

  draw(time: number): void {
    const ctx = fit(this.el);
    const W = this.el.clientWidth;
    const H = this.el.clientHeight;
    ctx.fillStyle = "#0d1117";
    ctx.fillRect(0, 0, W, H);
    ctx.font = "11px system-ui, sans-serif";
    ctx.fillStyle = "#4b5563";
    ctx.fillText(this.peaks ? this.label : "Reading " + this.label + "…", 10, 16);
    const p = this.peaks;
    if (!p || !this.duration) return;
    const lane = (H - 28) / 2;
    const head = (time / this.duration) * W;
    for (let c = 0; c < 2; c++) {
      const mid = 24 + lane * c + lane / 2;
      ctx.fillStyle = "#4b5563";
      ctx.fillText(c ? "R" : "L", W - 14, mid + 4);
      for (let x = 0; x < W - 20; x++) {
        const b = Math.min(BUCKETS - 1, Math.floor((x / W) * BUCKETS));
        const o = (b * 2 + c) * 3;
        const past = x < head;
        ctx.fillStyle = past ? "#3d5a99" : "#273040";
        ctx.fillRect(
          x,
          mid - p[o + 1] * lane * 0.48,
          1,
          Math.max(1, (p[o + 1] - p[o]) * lane * 0.48),
        );
        ctx.fillStyle = past ? "#7aa2f7" : "#4b5a73";
        ctx.fillRect(x, mid - p[o + 2] * lane * 0.48, 1, Math.max(1, p[o + 2] * 2 * lane * 0.48));
      }
    }
    ctx.fillStyle = "#e6edf3";
    ctx.fillRect(head, 20, 1, H - 20);
    ctx.fillText(fmtTime(time), Math.min(head + 4, W - 60), H - 6);
  }
}

function envelope(pcm: Uint8Array): Float32Array {
  const s = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.byteLength >> 1);
  const frames = s.length >> 1;
  const out = new Float32Array(BUCKETS * 6);
  for (let b = 0; b < BUCKETS; b++) {
    const a = Math.floor((b * frames) / BUCKETS);
    const z = Math.max(a + 1, Math.floor(((b + 1) * frames) / BUCKETS));
    for (let c = 0; c < 2; c++) {
      let lo = 0;
      let hi = 0;
      let sq = 0;
      for (let i = a; i < z && i < frames; i++) {
        const v = s[i * 2 + c] / 32768;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
        sq += v * v;
      }
      const o = (b * 2 + c) * 3;
      out[o] = lo;
      out[o + 1] = hi;
      out[o + 2] = Math.sqrt(sq / (z - a));
    }
  }
  return out;
}
