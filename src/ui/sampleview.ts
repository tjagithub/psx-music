import {decodeSample} from "@psx/spu/adpcm";
import {Envelope, OFF, SUSTAIN} from "@psx/spu/envelope";
import {fit, fmtBytes, h} from "./dom";

export interface SampleInfo {
  title: string;
  data: Uint8Array;
  rate: number;
  adsr?: [number, number];
  detail?: string;
}

/** Waveform (with loop region) and ADSR curve for one SPU-ADPCM sample. */
export class SampleView {
  readonly el = h("div", {class: "sample"});
  private wave = h("canvas", {class: "wave"});
  private env = h("canvas", {class: "env"});
  private info = h("div", {class: "sample-info"});
  private titleEl = h("div", {class: "sample-title"}, "Select a tone or sample");
  private cur: SampleInfo | null = null;
  private pcm: Int16Array = new Int16Array(0);
  private loopStart = -1;
  private playBtn = h(
    "button",
    {class: "btn play", onclick: () => (this.timer ? this.stop() : this.play())},
    "▶ Play sample",
  );
  private timer = 0;
  onPlay: (data: Uint8Array, rate: number) => void = () => {};
  onStop: () => void = () => {};
  onExport: (pcm: Int16Array, rate: number, title: string) => void = () => {};

  constructor() {
    const exp = h(
      "button",
      {
        class: "btn",
        onclick: () => this.cur && this.onExport(this.pcm, this.cur.rate, this.cur.title),
      },
      "⤓ WAV",
    );
    this.el.append(
      h("div", {class: "sample-head"}, this.titleEl, this.playBtn, exp),
      this.wave,
      h("div", {class: "sample-foot"}, this.info, this.env),
    );
  }

  /** Plays the shown sample once; the button reads Stop until it ends. */
  play(): void {
    const s = this.cur;
    if (!s || this.pcm.length === 0) return;
    this.onPlay(s.data, s.rate);
    this.setPlaying((this.pcm.length / s.rate) * 1000 + 100);
  }

  /** Stops the sample if it is playing. */
  stop(): void {
    if (this.timer) this.onStop();
    this.setPlaying(0);
  }

  private setPlaying(ms: number): void {
    clearTimeout(this.timer);
    this.timer = ms > 0 ? window.setTimeout(() => this.setPlaying(0), ms) : 0;
    this.playBtn.textContent = this.timer ? "■ Stop" : "▶ Play sample";
  }

  show(s: SampleInfo | null): void {
    this.stop();
    this.cur = s;
    if (!s) {
      this.pcm = new Int16Array(0);
      this.titleEl.textContent = "Select a tone or sample";
      this.info.textContent = "";
      this.draw();
      return;
    }
    const d = decodeSample(s.data, 0, s.data.length);
    this.pcm = d.pcm;
    this.loopStart = d.loopStart;
    this.titleEl.textContent = s.title;
    const secs = d.pcm.length / s.rate;
    this.info.replaceChildren(
      h(
        "div",
        {},
        d.pcm.length
          + " samples · "
          + secs.toFixed(3)
          + " s @ "
          + s.rate
          + " Hz · "
          + fmtBytes(s.data.length),
      ),
      h("div", {}, d.loopStart >= 0 ? "Loops from sample " + d.loopStart : "One-shot (no loop)"),
      s.adsr
        ? h("div", {}, "ADSR " + s.adsr.map((v) => v.toString(16).padStart(4, "0")).join(" "))
        : "",
      s.detail ? h("div", {}, s.detail) : "",
    );
    this.draw();
  }

  draw(): void {
    this.drawWave();
    this.drawEnv();
  }

  private drawWave(): void {
    const ctx = fit(this.wave);
    const W = this.wave.clientWidth;
    const H = this.wave.clientHeight;
    ctx.fillStyle = "#0d1117";
    ctx.fillRect(0, 0, W, H);
    const pcm = this.pcm;
    if (pcm.length === 0) return;
    if (this.loopStart >= 0) {
      ctx.fillStyle = "rgba(105,219,124,0.10)";
      const x = (this.loopStart / pcm.length) * W;
      ctx.fillRect(x, 0, W - x, H);
      ctx.fillStyle = "#69db7c";
      ctx.fillRect(x, 0, 1, H);
    }
    ctx.fillStyle = "#273040";
    ctx.fillRect(0, H / 2, W, 1);
    ctx.fillStyle = "#7aa2f7";
    const per = pcm.length / W;
    for (let x = 0; x < W; x++) {
      let lo = 32767;
      let hi = -32768;
      const a = Math.floor(x * per);
      const b = Math.max(a + 1, Math.floor((x + 1) * per));
      for (let i = Math.max(0, a - 1); i < b && i < pcm.length; i++) {
        if (pcm[i] < lo) lo = pcm[i];
        if (pcm[i] > hi) hi = pcm[i];
      }
      const y1 = H / 2 - (hi / 32768) * (H / 2 - 2);
      const y2 = H / 2 - (lo / 32768) * (H / 2 - 2);
      ctx.fillRect(x, y1, 1, Math.max(1, y2 - y1));
    }
  }

  private drawEnv(): void {
    const ctx = fit(this.env);
    const W = this.env.clientWidth;
    const H = this.env.clientHeight;
    ctx.fillStyle = "#0d1117";
    ctx.fillRect(0, 0, W, H);
    const adsr = this.cur?.adsr;
    if (!adsr) return;
    const e = new Envelope();
    e.setAdsr(adsr[0], adsr[1]);
    e.keyOn();
    const pts: number[] = [];
    let n = 0;
    let held = -1;
    const max = 44100 * 6;
    while (n < max) {
      e.tick();
      n++;
      if (held < 0 && (e.phase === SUSTAIN || n > 44100 * 2)) held = n;
      if (held >= 0 && n === held + 22050) e.keyOff();
      if (n % 64 === 0) pts.push(e.level / 32767);
      if (e.phase === OFF) break;
    }
    const dx = W / Math.max(1, pts.length);
    ctx.strokeStyle = "#ffa94d";
    ctx.beginPath();
    pts.forEach((v, i) =>
      i ? ctx.lineTo(i * dx, H - 4 - v * (H - 8)) : ctx.moveTo(0, H - 4 - v * (H - 8)),
    );
    ctx.stroke();
    ctx.fillStyle = "#6b7280";
    ctx.font = "10px system-ui, sans-serif";
    ctx.fillText(
      "ADSR · " + (n / 44100).toFixed(2) + " s (key off after sustain + 0.5 s)",
      6,
      H - 8,
    );
  }
}
