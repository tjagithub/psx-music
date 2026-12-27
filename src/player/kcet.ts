// Konami's KCET driver (Vandal Hearts 2, Silent Hill), from the game's code: docs/konami-vh2.md.
// Pitches are in 1/128 semitones. Everything here steps once per LFO update (52.5 Hz).
import {KCET_RANDOM} from "./kcet-random";
import {ToneEdits} from "./kcet-tones";

interface Setting {
  delay: number;
  rate: number;
  depth: number;
  fade: number;
  step: number;
}

/** One voice's vibrato or tremolo. */
interface Wave extends Setting {
  wait: number;
  phase: number;
  faded: number;
  now: number;
  value: number;
}

interface Chan {
  vib: Setting;
  trem: Setting;
  rdmSpeed: number;
  rdmDepth: number;
  /** CC 1-3: a triangle all the channel's notes share. */
  mod: {swap: boolean; on: boolean; depth: number; rate: number; step: number; up: boolean};
  modAt: number;
  mono: boolean;
  /** CC 4: a note on puts the bend back to the centre. */
  centre: boolean;
  square: boolean;
  invert: boolean;
  /** Portamento: time, the last key, and the slide from it. */
  time: number;
  prev: number;
  target: number;
  slideStep: number;
  at: number;
}

interface Note {
  ch: number;
  /** Key on without a note off yet, even when the sample has ended. */
  held: boolean;
  note: number;
  base: number;
  vib: Wave;
  trem: Wave;
  rdm: {speed: number; depth: number; count: number; at: number; value: number};
}

/** Loudest voice volume the driver computes, and the register's top (0x800e8058). */
const FULL = 15507;
const TOP = 0x3fff;

const setting = (): Setting => ({delay: 0, rate: 0, depth: 0, fade: 0, step: 0});
const wave = (s: Setting): Wave => ({...s, wait: 0, phase: 0, faded: 0, now: 0, value: 0});

const freshChan = (): Chan => ({
  vib: setting(),
  trem: setting(),
  rdmSpeed: 0,
  rdmDepth: 0,
  mod: {swap: false, on: false, depth: 0, rate: 0, step: 0, up: false},
  modAt: 0,
  mono: false,
  centre: false,
  square: false,
  invert: false,
  time: 0,
  prev: 60,
  target: 0,
  slideStep: 0,
  at: 0,
});

/** The driver's triangle: 0, 128 at phase 64, 0, -128 at 192. */
export function triangle(phase: number): number {
  const half = phase & 127;
  const v = half <= 64 ? 2 * half : 256 - 2 * half;
  return phase & 128 ? -v : v;
}

function setWave(s: Setting, field: number, v: number, scale: number): void {
  if (field === 0) s.delay = v * 2;
  else if (field === 1) s.rate = v;
  else if (field === 2) Object.assign(s, {depth: v * scale, fade: 0});
  else if (field === 3) {
    s.fade = v;
    if (v) s.step = Math.max(1, Math.floor(s.depth / v));
  }
}

/** One update; the value is the triangle times the faded depth, over 2 to the shift. */
function stepWave(w: Wave, shift: number): void {
  if (!w.depth) return;
  if (w.wait !== w.delay) {
    w.wait++;
    return;
  }
  if (w.faded >= w.fade) w.now = w.depth;
  else {
    w.now = w.faded ? w.now + w.step : w.step;
    w.faded++;
  }
  w.phase = (w.phase + w.rate) & 0xff;
  w.value = Math.trunc((triangle(w.phase) * w.now) / 2 ** shift);
}

/** Controllers that set one channel field. */
const SWITCHES: Record<number, (c: Chan, v: number) => void> = {
  4: (c, v) => (c.centre = v >= 64),
  5: (c, v) => (c.time = v),
  12: (c, v) => (c.square = v >= 64),
  13: (c, v) => (c.rdmSpeed = v),
  14: (c, v) => (c.rdmDepth = v),
  15: (c, v) => (c.invert = v > 0),
  126: (c, v) => (c.mono = v > 0),
};

function stepMod(c: Chan): void {
  const {on, step, depth, up} = c.mod;
  if (!on) c.modAt = 0;
  else if (up && c.modAt + step < depth) c.modAt += step;
  else if (!up && c.modAt - step > -depth) c.modAt -= step;
  else {
    c.modAt = up ? depth : -depth;
    c.mod.up = !up;
  }
}

function stepSlide(c: Chan): void {
  if (!c.time || c.at === c.target) return;
  const left = Math.abs(c.target - c.at);
  c.at = c.slideStep < left ? c.at + Math.sign(c.target) * c.slideStep : c.target;
}

function stepRandom(r: Note["rdm"]): void {
  if (!r.speed) return;
  const count = r.count + r.speed;
  r.count = count & 0xff;
  if (r.count < 0x7f && r.speed !== 0x7f) return;
  r.count &= 0x7f;
  r.value = Math.trunc((KCET_RANDOM[r.at] * r.depth) / 4);
  r.at = (r.at + 1) & 0xff;
}

export class Kcet {
  readonly chans = Array.from({length: 32}, freshChan);
  readonly tones = new ToneEdits();
  private readonly notes: (Note | undefined)[] = [];
  private songVol = 127;

  /** A controller the common ones don't cover; true when sounding notes change with it. */
  control(ch: number, n: number, v: number): boolean {
    const c = this.chans[ch];
    if (!c) return false;
    if (n >= 1 && n <= 3) this.modulation(c, n, v);
    else if (n >= 20 && n <= 23) setWave(c.vib, n - 20, v, 16);
    else if (n >= 25 && n <= 28) setWave(c.trem, n - 25, v, 128);
    else if (n === 119) this.tones.restore();
    else if (n === 30) this.songVol = v;
    else SWITCHES[n]?.(c, v);
    return n === 12 || n === 15 || n === 30;
  }

  /** CC 1 sets the depth and CC 2 the rate; CC 3 from 64 on swaps them (0x800ea4cc). */
  private modulation(c: Chan, n: number, v: number): void {
    const m = c.mod;
    if (n === 3) m.swap = v >= 64;
    else if ((n === 2) === m.swap) {
      m.depth = v * 2;
    } else {
      m.rate = v;
    }
    if (n !== 1) return;
    m.on = v > 0;
    if (!m.rate || !m.depth) c.modAt = 0;
    else m.step = m.swap ? 2 * Math.trunc(m.depth / m.rate) : Math.trunc((m.depth * 4) / m.rate);
  }

  /** NRPN 98=23 sets the key the next slide starts from. */
  slideFrom(ch: number, key: number): void {
    this.chans[ch].prev = key;
  }

  /** The voice a mono channel plays its next note on: its last one. */
  monoVoice(ch: number): number {
    return this.chans[ch].mono ? this.notes.findIndex((n) => n?.ch === ch) : -1;
  }

  held(voice: number): boolean {
    return !!this.notes[voice]?.held;
  }

  noteOn(voice: number, ch: number, note: number): void {
    const c = this.chans[ch];
    c.at = c.modAt = 0;
    let base = note;
    if (c.time) {
      base = c.prev;
      c.target = (note - c.prev) * 128;
      c.slideStep = Math.trunc((Math.abs(c.target) * 4) / c.time);
    }
    c.prev = note;
    const at = this.notes[voice]?.rdm.at ?? 0;
    const rdm = {speed: c.rdmSpeed, depth: c.rdmDepth, count: 0, at, value: 0};
    this.notes[voice] = {ch, held: true, note, base, vib: wave(c.vib), trem: wave(c.trem), rdm};
  }

  /** The voice no longer plays a channel's note. */
  forget(voice: number): void {
    this.notes[voice] = undefined;
  }

  noteOff(ch: number, note: number): void {
    for (const n of this.notes) if (n?.ch === ch && n.note === note) n.held = false;
  }

  /** One LFO update. */
  tick(): void {
    for (const c of this.chans) {
      stepMod(c);
      stepSlide(c);
    }
    for (const n of this.notes) {
      if (!n) continue;
      stepWave(n.vib, 10);
      stepWave(n.trem, 8);
      stepRandom(n.rdm);
    }
  }

  /** Semitones to add to a voice's own key. */
  semis(voice: number, ch: number): number {
    const n = this.notes[voice];
    if (n?.ch !== ch) return 0;
    const c = this.chans[ch];
    return n.base - n.note + (n.vib.value + n.rdm.value + c.at + c.modAt) / 128;
  }

  /** The two sides of a voice from their linear levels (1 = the driver's loudest). */
  volume(voice: number, ch: number, l: number, r: number): [number, number] {
    const n = this.notes[voice];
    const c = this.chans[ch];
    if (n?.ch !== ch || !c) return [l, r];
    const side = (x: number): number => {
      const v = (x * FULL * this.songVol) / 127;
      const reg = c.square ? (v * v) / 0x4000 : v;
      return reg && Math.max(0, Math.min(TOP, reg + n.trem.value)) / FULL;
    };
    // the tremolo writes both sides as they are, without the inversion
    return [side(l), side(r) * (c.invert && !n.trem.depth ? -1 : 1)];
  }

  sliding(ch: number): boolean {
    const c = this.chans[ch];
    return c.time > 0 && c.at !== c.target;
  }

  /** The voice's running waves, for the rack. */
  waves(voice: number): Pick<Note, "vib" | "trem"> | undefined {
    return this.notes[voice];
  }
}
