import * as S from "@psx/formats/seq";
import type {Tone} from "@psx/formats/vab";
import type {Voice} from "@psx/spu/voice";
import {freshAdsr, overrideAdsr} from "../adsr";
import {CHANNELS, perChannel} from "../channel";
import {SoundDriver, type Mix, perVoice, register} from "../driver";
import * as L from "../driver-lfo";
import {fineSemis} from "../konami-lfo";
import {channelLfo, LFO_KINDS} from "../rack-wave";
import type {Bank, RackLfo} from "../types";

/** A pitch slide: semitones aimed for, 16.16 offset, step per song tick, ticks left. */
interface Slide {
  keys: number;
  acc: number;
  step: number;
  left: number;
}
const freshSlide = (): Slide => ({keys: 0, acc: 0, step: 0, left: 0});
const freshState = () => ({
  /** Overrides by event field - 1 (-1 = use the tone's), applied at key on. */
  adsr: freshAdsr(),
  lfo: [L.freshLfo(), L.freshLfo(), L.freshLfo(), L.freshLfo()],
  /** The next note-off and note-on slur. */
  slur: false,
  slurs: 0,
});

/** AKAO, FFT and MGS: the song's own events set the LFOs, slurs, slides and envelopes. */
export class EventDriver extends SoundDriver {
  private state = perChannel(freshState);
  private readonly slides = perVoice(freshSlide);
  /** Voices past a note-off under a slur: still keyed, waiting for the next note's pitch. */
  readonly waiting = perVoice(() => false);

  override reset(): void {
    this.state = perChannel(freshState);
  }

  override event(e: S.SeqEvent): void {
    const s = this.state[e.ch];
    if (e.kind === S.GLIDE) this.glideTo(e.ch, e.a, e.b);
    else if (e.kind === S.SLUR) s.slur = true;
    else if (e.kind === S.LFO) {
      L.lfoEvent(s.lfo[e.a >> 3], e.a & 7, e.b);
      this.desk.refresh(e.ch);
    } else if (e.kind === S.ADSR) {
      if (e.a === S.RELEASE_CUT) this.cutRelease(e.ch, e.b);
      else if (e.a === 0) s.adsr.fill(-1);
      else s.adsr[e.a - 1] = e.b;
    }
  }

  override noteOn(c: number, note: number, vel: number, bank: Bank): void {
    if (this.state[c].slur && this.slurTo(c, note, vel)) return;
    this.cutMono(c);
    if (!bank.programs[this.desk.ch[c].program]) return;
    this.restartLfos(c);
    super.noteOn(c, note, vel, bank);
  }

  override noteDone(c: number): void {
    this.state[c].slur = false;
  }

  override holds(v: Voice): boolean {
    if (this.state[v.ch].slur) this.waiting[v.index] = true;
    return this.state[v.ch].slur;
  }

  /** Moves the waiting voices to the new note; false when a fresh key on is needed. */
  private slurTo(c: number, note: number, vel: number): boolean {
    const held = this.desk.spu.voices.filter(
      (v) => v.on && v.keyed && v.ch === c && this.waiting[v.index],
    );
    for (const v of held) this.waiting[v.index] = false;
    if (held.length === 0 || held.some((v) => !v.tone || note < v.tone.min || note > v.tone.max)) {
      for (const v of held) v.keyOff();
      return false;
    }
    this.state[c].slurs++;
    this.restartLfos(c);
    for (const v of held) {
      v.note = note;
      v.vel = vel;
      this.slides[v.index] = freshSlide();
      this.desk.apply(v);
    }
    return true;
  }

  /** Slides the held note from the pitch it has to its note + the keys so far. */
  private glideTo(c: number, key: number, len: number): void {
    for (const v of this.desk.spu.voices) {
      if (!v.on || !v.keyed || v.ch !== c || !v.tone) continue;
      const g = this.slides[v.index];
      const s = this.semis(v, v.tone);
      const from = register(s) * 65536 + g.acc;
      g.keys += key;
      g.step = Math.trunc((register(s + g.keys) * 65536 - from) / len);
      g.left = len;
    }
  }

  private restartLfos(c: number): void {
    const l = this.state[c].lfo;
    for (const x of l) L.restartLfo(x);
    l[S.LFO_VIB].value = l[S.LFO_TREM].value = 0;
    // FFT's LFOs step in the tick of the key on too
    for (const x of l) if (x.wave.fine === "tick") L.lfoSongTick(x);
  }

  /** The driver's voice restarts even when the new note's instrument is empty. */
  private cutMono(c: number): void {
    if (!this.song.mono || c >= CHANNELS) return;
    for (const v of this.desk.spu.voices) if (v.ch === c) v.kill();
  }

  /** Sets the release rate; without one, 8 and slower become 7 (the envelope has rates times 4). */
  private cutRelease(c: number, rate: number): void {
    for (const v of this.desk.spu.voices)
      if (v.on && v.ch === c && (rate || v.env.releaseRate >= 8 << 2))
        v.env.releaseRate = (rate || 7) << 2;
  }

  override adsr(c: number, t: Tone): [number, number] {
    return overrideAdsr(t.adsr1, t.adsr2, this.state[c].adsr);
  }

  override started(v: Voice): void {
    this.waiting[v.index] = false;
    this.slides[v.index] = freshSlide();
  }

  override mix(v: Voice): Mix {
    const {vol, expr, pan} = this.desk.ch[v.ch];
    const {lfo} = this.state[v.ch];
    return {vol: vol + L.volumeSwing(lfo[S.LFO_TREM]), expr, pan: pan + L.panSwing(lfo[S.LFO_PAN])};
  }

  override levels(v: Voice, _t: Tone, pan: number, _mix: Mix, level: number): [number, number] {
    const [l, r] = this.sides(pan);
    const g = this.loudness(level) * L.tremolo(this.state[v.ch].lfo[S.LFO_TREM]);
    const boost = this.song.panLevel?.[Math.round(pan)] ?? 1;
    return [g * boost * l, g * boost * r];
  }

  override pitch(v: Voice, t: Tone): number {
    const {lfo} = this.state[v.ch];
    const semis = this.semis(v, t) + fineSemis(lfo[S.LFO_VIB]) + fineSemis(lfo[S.LFO_RDM]);
    return (
      L.vibrato(lfo[S.LFO_VIB], register(semis)) + Math.floor(this.slides[v.index].acc / 65536)
    );
  }

  override tick(): void {
    this.step(L.lfoTick);
  }

  /** LFO delays, depth slides and pitch slides. */
  override songTick(): void {
    this.step(L.lfoSongTick);
    for (const v of this.desk.spu.voices) {
      const g = this.slides[v.index];
      if (!v.on || !g.left) continue;
      g.left--;
      g.acc += g.step;
      this.desk.apply(v);
    }
  }

  private step(one: (l: L.Lfo) => boolean): void {
    for (let c = 0; c < CHANNELS; c++)
      if (this.state[c].lfo.map(one).some(Boolean)) this.desk.refresh(c);
  }

  override lfos(c: number, _voices: Voice[], songTick: number): RackLfo[] {
    return LFO_KINDS.flatMap(([kind, i]) => {
      const l = this.state[c].lfo[i];
      return l.on ? [channelLfo(kind, c, l, songTick)] : [];
    });
  }

  override sliding(_c: number, voices: Voice[]): boolean {
    return voices.some((v) => this.slides[v.index].left > 0);
  }

  override slurs(c: number): number {
    return this.state[c].slurs;
  }
}
