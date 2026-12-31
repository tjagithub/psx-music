import {END, REVERB_DEPTH, type SeqEvent, type Sequence, TEMPO} from "@psx/formats/seq";
import {oneShot} from "@psx/spu/adpcm";
import {RATE, Spu, VOICES} from "@psx/spu/spu";
import {SeqCursor} from "@psx/formats/cursor";
import {songBank} from "./song-bank";
import {rackState} from "./rack";
import {AUDITION} from "./channel";
import {Sequencer} from "./sequencer";

import {type Bank, CH_STRIDE, type Msg, type Options, type Snapshot, VOICE_STRIDE} from "./types";

/** Samples per driver LFO tick: VBlank (60 Hz) unless the song names its driver's rate. */
const lfoStep = (seq: Sequence | null): number => RATE / (seq?.driverHz ?? 60);

/** Transport + sequencer + SPU. Pure TS so it runs in an AudioWorklet, a worker or tests. */
export class Engine {
  readonly spu = new Spu();
  readonly seqr = new Sequencer(this.spu);
  private seq: Sequence | null = null;
  private cursor: SeqCursor | null = null;
  playing = false;
  ended = false;
  time = 0;
  tempo = 500000;
  loops = 2;
  fadeSec = 8;
  master = 1;
  /** The depth set in the options, and the one the song's last depth event set. */
  private depth = 0x3000;
  private songDepth: number | null = null;
  private wait = 0;
  private seqDone = false;
  private silent = false;
  private doneAt = -1;
  private fadeAt = -1;
  private auditionBank: Bank | null = null;
  private lfoWait = RATE / 60;
  /** Samples to the next song tick, for driver LFO delays and slides. */
  private tickWait = 0;

  handle(m: Msg): void {
    switch (m.t) {
      case "load":
        this.load(m.seq, m.bank);
        break;
      case "play":
        this.play();
        break;
      case "pause":
        this.playing = false;
        this.seqr.releaseSong();
        break;
      case "stop":
        this.playing = false;
        this.ended = false;
        this.rewind();
        break;
      case "seek":
        this.seekTo(m.sec);
        break;
      case "opts":
        this.setOptions(m);
        break;
      case "audition":
        this.auditionBank = m.bank;
        break;
      case "note":
        this.auditionNote(m.on, m.prog, m.note, m.vel);
        break;
      case "vag":
        this.playVag(m.data, m.rate);
        break;
    }
  }

  private load(seq: Sequence | null, bank: Bank | null): void {
    this.seq = seq;
    this.seqr.load(seq, bank && seq?.instruments ? songBank(bank, seq.instruments) : bank);
    this.lfoWait = lfoStep(seq);
    this.spu.setClock(seq?.spuHz ?? RATE);
    this.playing = false;
    this.ended = false;
    this.rewind();
  }

  private play(): void {
    if (this.ended) this.rewind();
    this.ended = false;
    this.playing = !!this.seq;
  }

  private setOptions(o: Options): void {
    if (o.loops !== undefined) this.loops = o.loops;
    if (o.fadeSec !== undefined) this.fadeSec = o.fadeSec;
    if (o.master !== undefined) this.master = o.master;
    if (o.reverbType !== undefined) this.spu.reverb.setPreset(o.reverbType);
    if (o.reverbDepth !== undefined) this.depth = o.reverbDepth;
    this.setDepth(this.songDepth);
    if (o.reverbMode !== undefined) this.seqr.reverbMode = o.reverbMode;
    if (o.mute !== undefined) this.seqr.mute = o.mute;
    this.seqr.refresh();
  }

  /** A depth the song sets keeps its ratio to the song's first one, so a user's change holds. */
  private setDepth(own: number | null): void {
    this.songDepth = own;
    const first = this.seq?.reverb?.depth;
    const scaled = own === null ? this.depth : first ? (this.depth * own) / first : own;
    this.spu.reverb.depth = Math.min(0x7fff, Math.round(scaled));
  }

  private auditionNote(on: boolean, prog: number, note: number, vel: number): void {
    if (!on) {
      this.seqr.noteOff(AUDITION, note);
      return;
    }
    this.seqr.ch[AUDITION].program = prog;
    this.seqr.noteOn(AUDITION, note, vel, this.auditionBank);
  }

  private playVag(data: Uint8Array | null, rate: number): void {
    this.seqr.releaseChannel(AUDITION);
    if (!data) return;
    const v = this.seqr.alloc();
    v.keyOn(oneShot(data), 0, 0x000f, 0x1fca);
    v.tone = null;
    v.vag = 0;
    v.ch = AUDITION;
    v.note = 60;
    v.keyed = true;
    v.volL = v.volR = 0.8;
    v.reverb = false;
    v.pitch = Math.min(0x3fff, Math.round((rate / RATE) * 0x1000));
  }

  private spt(): number {
    return this.seq ? (RATE * this.tempo) / 1e6 / this.seq.resolution : 1;
  }

  private rewind(): void {
    this.seqr.reset();
    this.cursor = this.seq ? new SeqCursor(this.seq) : null;
    this.setDepth(null);
    this.tempo = this.seq?.tempo ?? 500000;
    this.time = 0;
    this.seqDone = !this.seq;
    this.doneAt = -1;
    this.fadeAt = -1;
    this.wait = (this.cursor?.event?.delta ?? 0) * this.spt();
    this.tickWait = this.spt();
  }

  private pump(): void {
    const c = this.cursor;
    if (!c) return;
    while (!this.seqDone && this.wait <= 0) {
      const e = c.event;
      if (!e || e.kind === END) {
        this.finishSequence();
        break;
      }
      this.playEvent(e);
      const before = c.passes;
      c.next();
      if (c.infinite && c.passes > before && c.passes >= this.loops && this.fadeAt < 0)
        this.fadeAt = this.time;
      const nx = c.event;
      if (nx) {
        this.wait += nx.delta * this.spt();
      } else {
        this.finishSequence();
      }
    }
  }

  private playEvent(e: SeqEvent): void {
    if (e.kind === TEMPO) this.tempo = e.a;
    else if (e.kind === REVERB_DEPTH) this.setDepth(e.a);
    else this.seqr.event(e, this.silent);
  }

  private finishSequence(): void {
    this.seqDone = true;
    this.doneAt = this.time;
    this.seqr.releaseSong();
  }

  private seekTo(sec: number): void {
    const was = this.playing;
    this.rewind();
    this.silent = true;
    while (!this.seqDone && this.time + this.wait / RATE < sec) {
      this.time += this.wait / RATE;
      this.wait = 0;
      this.pump();
      if (this.fadeAt >= 0 && this.time >= this.fadeAt + this.fadeSec) break;
    }
    this.silent = false;
    if (!this.seqDone) {
      this.wait -= (sec - this.time) * RATE;
      this.time = sec;
    }
    this.playing = was;
    this.ended = false;
  }

  private gain(): number {
    if (this.fadeAt < 0) return this.master;
    if (this.fadeSec <= 0) return 0;
    return this.master * Math.max(0, 1 - (this.time - this.fadeAt) / this.fadeSec);
  }

  private checkEnd(): void {
    const faded = this.fadeAt >= 0 && this.time >= this.fadeAt + this.fadeSec;
    const quiet =
      this.seqDone && (this.time - this.doneAt > 6 || !this.spu.voices.some((v) => v.on));
    if (!faded && !quiet) return;
    this.playing = false;
    this.ended = true;
    this.seqr.reset();
  }

  render(L: Float32Array, R: Float32Array, off: number, n: number): void {
    let pos = 0;
    while (pos < n) {
      const ticks = this.playing && !!this.seq?.driverHz;
      const chunk = this.nextChunk(n - pos, ticks);
      this.spu.render(L, R, off + pos, chunk, this.gain());
      this.clockLfo(chunk);
      if (ticks) this.clockTick(chunk);
      if (this.playing) {
        this.wait -= chunk;
        this.time += chunk / RATE;
        this.checkEnd();
      }
      pos += chunk;
    }
  }

  /** Runs the due song events, then gives the samples to the next event, tick or LFO step. */
  private nextChunk(left: number, ticks: boolean): number {
    let chunk = left;
    if (this.playing && !this.seqDone) {
      this.pump();
      if (!this.seqDone) chunk = Math.min(chunk, Math.max(1, Math.ceil(this.wait)));
    }
    if (ticks) chunk = Math.min(chunk, Math.max(1, Math.ceil(this.tickWait)));
    return Math.min(chunk, Math.max(1, Math.ceil(this.lfoWait)));
  }

  private clockLfo(samples: number): void {
    this.lfoWait -= samples;
    if (!(this.lfoWait <= 0)) return;
    this.lfoWait += lfoStep(this.seq);
    this.seqr.driver.tick();
  }

  private clockTick(samples: number): void {
    this.tickWait -= samples;
    if (!(this.tickWait <= 0)) return;
    this.tickWait += this.spt();
    this.seqr.driver.songTick();
  }

  snapshot(): Snapshot {
    const voices = new Float32Array(VOICES * VOICE_STRIDE);
    this.spu.voices.forEach((v, k) => {
      const o = k * VOICE_STRIDE;
      voices[o] = v.on ? v.env.phase : 0;
      voices[o + 1] = v.ch;
      voices[o + 2] = v.note;
      voices[o + 3] = v.env.level / 32767;
      voices[o + 4] = v.volL;
      voices[o + 5] = Math.abs(v.volR);
      voices[o + 6] = v.vag;
    });
    const channels = new Float32Array(this.seqr.ch.length * CH_STRIDE);
    this.seqr.ch.forEach((c, k) => {
      const o = k * CH_STRIDE;
      channels.set([c.program, c.vol, c.expr, c.pan, c.bend, c.sustain ? 1 : 0], o);
    });
    const snap: Snapshot = {
      t: "snap",
      time: this.time,
      playing: this.playing,
      ended: this.ended,
      tempo: this.tempo,
      gain: this.gain(),
      peakL: this.spu.peakL,
      peakR: this.spu.peakR,
      voices,
      channels,
      scopes: this.spu.scopes(),
      rack: rackState(this.seqr, this.spt() / lfoStep(this.seq)),
    };
    this.spu.peakL = this.spu.peakR = 0;
    return snap;
  }
}
