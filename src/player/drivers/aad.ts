import {REFRESH, type SeqEvent} from "@psx/formats/seq";
import type {Tone} from "@psx/formats/vab";
import type {Voice} from "@psx/spu/voice";
import {SoundDriver, type Mix, perVoice} from "../driver";

/** Crystal Dynamics' pan: channel, then tone; a pan to the right sets left from what right has. */
function squarePan(...pans: number[]): [left: number, right: number] {
  let [l, r] = [1, 1];
  for (const p of pans) {
    if (p > 64) l = (r * ((128 - p) ** 2 - 1)) / 4096;
    else if (p < 63) r = (l * ((p + 1) ** 2 + 1)) / 4096;
  }
  return [l, r];
}

/** Crystal Dynamics: volume and pan reach a sounding note only on REFRESH. */
export class AadDriver extends SoundDriver {
  /** The channel settings each voice last got. */
  private readonly latched = perVoice((): Mix => ({vol: 127, expr: 127, pan: 64}));

  override event(e: SeqEvent): void {
    if (e.kind !== REFRESH) return;
    for (const v of this.desk.spu.voices) if (v.on && v.ch === e.ch) this.latch(v);
    this.desk.refresh(e.ch);
  }

  override started(v: Voice): void {
    this.latch(v);
  }

  private latch(v: Voice): void {
    this.latched[v.index] = {...this.desk.ch[v.ch]};
  }

  override mix(v: Voice): Mix {
    return this.latched[v.index];
  }

  override levels(_v: Voice, t: Tone, _pan: number, mix: Mix, level: number): [number, number] {
    const [l, r] = squarePan(mix.pan, t.pan);
    const g = this.loudness(level);
    return [g * l, g * r];
  }
}
