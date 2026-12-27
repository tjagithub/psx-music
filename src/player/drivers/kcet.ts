import {type SeqEvent, TONE_EDIT} from "@psx/formats/seq";
import type {Program, Tone} from "@psx/formats/vab";
import type {Voice} from "@psx/spu/voice";
import {CHANNELS, perChannel} from "../channel";
import {SoundDriver, type Mix} from "../driver";
import {Kcet, triangle} from "../kcet";
import {POINTS} from "../rack-wave";
import type {Bank, RackLfo} from "../types";

const TRIANGLE = Float32Array.from({length: POINTS}, (_, k) => triangle((k * 256) / POINTS) / 128);

/** Konami's KCET driver, over the state that Kcet keeps. */
export class KcetDriver extends SoundDriver {
  private k = new Kcet();
  private slurred = perChannel(() => 0);

  override reset(): void {
    this.k = new Kcet();
    this.slurred = perChannel(() => 0);
  }

  override event(e: SeqEvent): void {
    if (e.kind !== TONE_EDIT) return;
    if (e.a === 23) this.k.slideFrom(e.ch, e.b);
    else this.k.tones.edit(this.desk.bank?.programs[this.desk.ch[e.ch].program], e.a, e.b);
  }

  override control(c: number, n: number, val: number): void {
    if (this.k.control(c, n, val)) this.desk.refresh(c);
  }

  override noteOn(c: number, note: number, vel: number, bank: Bank): void {
    if (c >= CHANNELS) return super.noteOn(c, note, vel, bank);
    const prog = bank.programs[this.desk.ch[c].program];
    if (!prog) return;
    for (const t of this.k.tones.tones(prog))
      if (!(note < t.min || note > t.max)) this.playTone(c, t, prog, bank, note, vel);
  }

  /** A mono channel stays on its voice, without a new key on if that is held. */
  private playTone(c: number, t: Tone, prog: Program, bank: Bank, note: number, vel: number): void {
    const {k, desk} = this;
    if (k.chans[c].centre) desk.ch[c].bend = 0;
    const own = desk.spu.voices[k.monoVoice(c)];
    if (!own || !k.held(own.index)) {
      own?.kill();
      desk.keyTone(c, t, prog, bank, note, vel, own);
      return;
    }
    Object.assign(own, {note, vel, tone: t, prog});
    own.env.setAdsr(t.adsr1, t.adsr2);
    this.slurred[c]++;
    k.noteOn(own.index, c, note);
    desk.apply(own);
  }

  override noteOff(c: number, note: number): void {
    this.k.noteOff(c, note);
  }

  override started(v: Voice): void {
    if (v.ch < CHANNELS) this.k.noteOn(v.index, v.ch, v.note);
    else this.k.forget(v.index);
  }

  override levels(v: Voice, _t: Tone, pan: number, _mix: Mix, level: number): [number, number] {
    const [l, r] = this.sides(pan);
    const [a, b] = this.k.volume(v.index, v.ch, level * l, level * r);
    const gain = this.song.gain ?? 1;
    return [a * gain, b * gain];
  }

  override semis(v: Voice, t: Tone): number {
    return super.semis(v, t) + this.k.semis(v.index, v.ch);
  }

  override tick(): void {
    this.k.tick();
    this.desk.refresh();
  }

  /** The vibrato and tremolo of the channel's last note, at their full depth. */
  override lfos(ch: number, voices: Voice[]): RackLfo[] {
    const last = voices.reduce((a, b) => (b.startedAt > a.startedAt ? b : a));
    const w = this.k.waves(last.index);
    if (!w) return [];
    const one = (kind: "vib" | "trem", depth: number): RackLfo[] => {
      const {phase, rate, wait, delay} = w[kind];
      if (!w[kind].depth) return [];
      const at = {phase: phase / 256, period: 256 / Math.max(1, rate), waiting: wait < delay};
      return [{kind, ch, wave: TRIANGLE, depth, ...at}];
    };
    return [
      ...one("vib", (100 * w.vib.depth) / 1024),
      ...one("trem", (50 * w.trem.depth) / 0x3fff),
    ];
  }

  override sliding(c: number): boolean {
    return this.k.sliding(c);
  }

  override slurs(c: number): number {
    return this.slurred[c];
  }
}
