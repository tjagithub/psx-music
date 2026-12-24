// Runs an AAD bank as the game's sequencer does: sequence 0 conducts, and starts, mutes and branches
// the music slots by variables that the game sets. See docs/crystal-aad.md.
import type {AadBank} from "./aad";
import {aadCommand} from "./aad-cmd";
import {findLoop, type Loop} from "./aad-loop";
import {AadOut} from "./aad-out";
import {type AadDriver, AadSlot, type AadTrack} from "./aad-slot";

const SLOTS = 4;
const MAX_STEP = 20_000; // commands at one moment, against endless loops

export class AadSim implements AadDriver {
  private readonly vars = new Uint8Array(256);
  /** Variables whose value the bank has looked at. */
  readonly reads = new Set<number>();
  readonly slots = Array.from({length: SLOTS}, (_, i) => new AadSlot(i));
  readonly out = new AadOut();
  now = 0;

  constructor(
    readonly bank: AadBank,
    private readonly game: Record<number, number>,
  ) {
    for (const [k, v] of Object.entries(game)) this.vars[+k] = v;
    this.assign(this.slots[0], 0);
    this.start(this.slots[0]);
  }

  getVar(n: number): number {
    this.reads.add(n);
    return this.vars[n];
  }

  /** The conductor clears some variables first; the game sets them after that. */
  setVar(n: number, v: number): void {
    if (n < 128 && !(this.now === 0 && n in this.game)) this.vars[n] = v;
  }

  assign(s: AadSlot, n: number): void {
    const seq = this.bank.seqs[n];
    if (!seq) return;
    this.stop(s);
    s.seq = seq;
    s.tempo ||= seq.tempo;
    s.mute = s.sustain = s.untransposed = 0;
    s.transpose.fill(0);
    this.init(s);
  }

  init(s: AadSlot): void {
    s.running = false;
    s.slot = s.index;
    s.delayed = s.delayedMute = s.delayedUnmute = 0;
    s.prog.fill(255);
    s.vol.fill(127);
    s.pan.fill(63);
    s.wheel.fill(8192);
    s.tick = 0;
    s.at = this.now;
    s.tracks = (s.seq?.tracks ?? []).map((start) => {
      const t = {start, pos: start, status: 0, last: 0, delta: 0, loops: [], indirect: 0};
      this.readDelta(t);
      return t;
    });
  }

  start(s: AadSlot): void {
    if (s.running || !s.seq) return;
    this.init(s);
    s.running = true;
    this.setTempo(s, s.tempo);
  }

  stop(s: AadSlot): void {
    this.out.release(this.now, s, 0xffff);
    this.init(s);
  }

  pause(s: AadSlot): void {
    s.tick = s.tickAt(this.now);
    s.at = this.now;
    s.running = false;
    this.out.release(this.now, s, 0xffff);
  }

  resume(s: AadSlot): void {
    if (!s.seq) return;
    s.tick = s.running ? s.tickAt(this.now) : s.tick;
    s.at = this.now;
    s.running = true;
    for (const t of s.tracks) t.last = s.tick;
  }

  setTempo(s: AadSlot, quarter: number): void {
    if (!quarter) return;
    s.tick = s.tickAt(this.now);
    s.at = this.now;
    s.tempo = quarter;
    // The first music slot leads the song's tempo.
    if (s.index === 1) this.out.tempo(this.now, quarter);
  }

  muteChannels(s: AadSlot, mask: number): void {
    s.delayedMute |= mask & s.delayed;
    const now = mask & ~s.delayed & 0xffff;
    s.mute |= now;
    this.out.release(this.now, s, now);
  }

  unmuteChannels(s: AadSlot, mask: number): void {
    s.delayedUnmute |= mask & s.delayed;
    s.mute &= ~(mask & ~s.delayed);
  }

  refresh(s: AadSlot, ch: number): void {
    this.out.refresh(this.now, s, ch);
  }

  private readDelta(t: AadTrack): void {
    const {d} = this.bank;
    let v = 0;
    let c = 0x80;
    while (c & 0x80 && t.pos < d.length) {
      c = d[t.pos++];
      v = v * 128 + (c & 0x7f);
    }
    t.delta = t.pos < d.length ? v : Infinity;
  }

  private note(s: AadSlot, c: number, note: number, vel: number): void {
    if ((s.mute >> c) & 1 || s.prog[c] === 255) return;
    const key = (s.untransposed >> c) & 1 ? note : (note + s.transpose[c]) & 0xff;
    if (vel) this.out.noteOn(this.now, s, c, note, key, vel);
    else this.out.noteOff(this.now, s, c, note);
  }

  private control(s: AadSlot, c: number, cc: number, v: number): void {
    const to = {7: s.vol, 10: s.pan}[cc & 15];
    if (!to) return;
    to[c] = v;
    if ((s.sustain >> c) & 1) this.out.refresh(this.now, s, c);
  }

  private midi(s: AadSlot, status: number, a: number, b: number): void {
    const c = status & 15;
    const kind = status >> 4;
    if (kind === 9) this.note(s, c, a, b);
    else if (kind === 11) this.control(s, c, a, b);
    else if (kind === 12) s.prog[c] = a;
    else if (kind === 14) {
      s.wheel[c] = (b << 7) | a;
      this.out.bend(this.now, s, c);
    }
  }

  private execute(s: AadSlot, t: AadTrack): void {
    const {d} = this.bank;
    const tracks = s.tracks;
    t.last += t.delta;
    if (d[t.pos] === 0xff) {
      const [cmd, len] = [d[t.pos + 1], d[t.pos + 2]];
      const p = d.slice(t.pos + 3, t.pos + 3 + len);
      t.pos += 3 + len;
      aadCommand(this, s, t, cmd, p);
    } else {
      if (d[t.pos] & 0x80) t.status = d[t.pos++];
      const one = t.status >> 4 === 12 || t.status >> 4 === 13;
      this.midi(s, t.status, d[t.pos], one ? 0 : d[t.pos + 1]);
      t.pos += one ? 1 : 2;
    }
    // A start or stop of this slot has put every track back to its beginning.
    if (s.tracks === tracks) this.readDelta(t);
  }

  /** Runs the slot's tracks up to now and returns how many commands that took. */
  private runSlot(s: AadSlot, limit: number): number {
    let n = 0;
    if (!s.running || s.nextDue() > this.now + 0.5) return n;
    for (let before = -1; before !== n && s.running;) {
      before = n;
      for (const t of s.tracks) {
        while (s.due(t) <= this.now + 0.5 && n < limit && s.running && s.tracks.includes(t)) {
          this.execute(s, t);
          n++;
        }
      }
    }
    return n;
  }

  /** Runs everything due now; false when the commands do not come to an end. */
  private step(): boolean {
    let left = MAX_STEP;
    for (const s of this.slots) left -= this.runSlot(s, left);
    return left > 0;
  }

  /** Plays until the song ends by itself, or for long enough to see how it repeats. */
  run(maxUs = 640e6): {end: number; loop: Loop | null} {
    while (this.step()) {
      const live = this.slots.filter((s) => s.running);
      const next = Math.min(...live.map((s) => s.nextDue()));
      if (next === Infinity || !live.some((s) => s.index)) return {end: this.now, loop: null};
      if (next > maxUs) break;
      this.now = Math.max(this.now, next);
    }
    return {end: this.now, loop: findLoop(this.out.events, this.now)};
  }
}
