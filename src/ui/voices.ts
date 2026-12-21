import {sampleNo} from "@psx/formats/vab";
import {AUDITION, CHANNELS} from "../player/sequencer";
import {type Snapshot, VOICE_STRIDE} from "../player/types";
import {SCOPE} from "@psx/spu/spu";
import {chColor, fit, h, noteName} from "./dom";

const COLS = 6;
const ROWS = 4;
const PHASES = ["", "A", "D", "S", "R"];

/** Oscilloscope per SPU hardware voice, with channel, note, ADSR phase and envelope level. */
export class VoiceScopes {
  readonly el = h("canvas", {class: "voices"});
  mute = 0;

  draw(s: Snapshot | null): void {
    const ctx = fit(this.el);
    const W = this.el.clientWidth;
    const H = this.el.clientHeight;
    const cw = W / COLS;
    const ch = H / ROWS;
    ctx.clearRect(0, 0, W, H);
    ctx.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace";
    for (let k = 0; k < 24; k++) {
      const x0 = (k % COLS) * cw;
      const y0 = Math.floor(k / COLS) * ch;
      const o = k * VOICE_STRIDE;
      const phase = s ? s.voices[o] : 0;
      const chn = s ? s.voices[o + 1] : -1;
      const col = chColor(chn);
      const muted = chn >= 0 && chn < CHANNELS && (this.mute >>> chn) & 1;
      drawCell(ctx, x0, y0, cw, ch, phase, col, muted);
      if (s && phase) drawScope(ctx, s, k, x0, y0, cw, ch, col, muted);
      ctx.fillStyle = phase ? "#c9d1d9" : "#4b5563";
      let label = "V" + String(k + 1).padStart(2, "0");
      if (s && phase) label += voiceInfo(s, o, chn, phase);
      ctx.fillText(label, x0 + 6, y0 + 13);
    }
  }
}

/** A voice's box, outlined while sounding, and its zero line. */
function drawCell(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  cw: number,
  ch: number,
  phase: number,
  col: string,
  muted: number | false,
): void {
  ctx.fillStyle = phase ? "#151b23" : "#11151b";
  ctx.fillRect(x0 + 1, y0 + 1, cw - 2, ch - 2);
  if (phase) {
    ctx.strokeStyle = col;
    ctx.globalAlpha = muted ? 0.25 : 0.6;
    ctx.strokeRect(x0 + 1.5, y0 + 1.5, cw - 3, ch - 3);
    ctx.globalAlpha = 1;
  }
  const mid = y0 + ch / 2 + 6;
  ctx.strokeStyle = "#232b36";
  ctx.beginPath();
  ctx.moveTo(x0 + 4, mid);
  ctx.lineTo(x0 + cw - 4, mid);
  ctx.stroke();
}

/** A voice's waveform and envelope level bar, inside its cell. */
function drawScope(
  ctx: CanvasRenderingContext2D,
  s: Snapshot,
  k: number,
  x0: number,
  y0: number,
  cw: number,
  ch: number,
  col: string,
  muted: number | false,
): void {
  const mid = y0 + ch / 2 + 6;
  const amp = (ch - 22) / 2;
  const base = k * SCOPE;
  const step = SCOPE / (cw - 8);
  ctx.strokeStyle = col;
  ctx.globalAlpha = muted ? 0.3 : 1;
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  for (let px = 0; px < cw - 8; px++) {
    const v = s.scopes[base + Math.floor(px * step)];
    const y = mid - Math.max(-1, Math.min(1, v * 1.5)) * amp;
    if (px) ctx.lineTo(x0 + 4 + px, y);
    else ctx.moveTo(x0 + 4, y);
  }
  ctx.stroke();
  ctx.lineWidth = 1;
  ctx.globalAlpha = 1;
  const lv = s.voices[k * VOICE_STRIDE + 3];
  ctx.fillStyle = col;
  ctx.fillRect(x0 + cw - 6, y0 + ch - 3 - lv * (ch - 6), 3, lv * (ch - 6));
}

/** Channel, note, ADSR phase and sample of a sounding voice; o is its snapshot offset. */
function voiceInfo(s: Snapshot, o: number, chn: number, phase: number): string {
  return (
    (chn === AUDITION ? " audition" : " ch" + (chn + 1))
    + " "
    + noteName(s.voices[o + 2])
    + " "
    + PHASES[phase]
    + (s.voices[o + 6] > 0 ? " s" + sampleNo(s.voices[o + 6]) : "")
  );
}
