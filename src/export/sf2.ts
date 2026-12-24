import {type Program, sampleNo, type Tone} from "@psx/formats/vab";
import type {Bank} from "../player/types";
import {decodeSample} from "@psx/spu/adpcm";
import {ATTACK, DECAY, Envelope, SUSTAIN} from "@psx/spu/envelope";
import {RATE} from "@psx/spu/spu";

export interface Sf2Options {
  name?: string;
  /**
   * The driver scales volumes linearly (KDT, FFT…); libsnd banks square the tone and program
   * volumes.
   */
  linear?: boolean;
}

// SoundFont 2.01 generator numbers.
const ATTACK_ENV = 34,
  DECAY_ENV = 36,
  INSTRUMENT = 41,
  KEY_RANGE = 43,
  PAN = 17,
  RELEASE_ENV = 38,
  SUSTAIN_ENV = 37;
const ATTENUATION = 48,
  FINE_TUNE = 52,
  ROOT_KEY = 58,
  SAMPLE_ID = 53,
  SAMPLE_MODES = 54;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const timecents = (sec: number) =>
  clamp(Math.round(1200 * Math.log2(Math.max(sec, 0.001))), -12000, 8000);
const DB60 = 0x7fff / 1000;

function run(e: Envelope, done: () => boolean, cap = 20 * RATE): number {
  let n = 0;
  for (; n < cap && !done(); n++) e.tick();
  return n / RATE;
}

/**
 * SPU ADSR registers as SoundFont envelope values (timecents, sustain in centibels), measured on
 * the SPU envelope.
 */
export function envelopeGens(
  a1: number,
  a2: number,
): {attack: number; decay: number; sustain: number; release: number} {
  const e = new Envelope();
  e.setAdsr(a1, a2);
  e.keyOn();
  const attack = run(e, () => e.phase !== ATTACK);
  let decay = 0.001;
  let sustain = 0;
  if (e.phase === DECAY) {
    const toLevel = run(e, () => e.phase !== DECAY);
    if (e.sustainDec && e.sustainRate !== 0x7f) {
      // A falling sustain: one SoundFont decay to silence over the time the SPU takes to drop 60 dB.
      decay = ((toLevel + run(e, () => e.level <= DB60)) * 1000) / 600;
      sustain = 1000;
    } else {
      sustain = clamp(Math.round(-200 * Math.log10(Math.max(e.sustainLevel, 1) / 0x7fff)), 0, 1440);
      if (sustain > 0) decay = (toLevel * 1000) / sustain;
    }
  }
  const r = new Envelope();
  r.setAdsr(a1, a2);
  r.level = 0x7fff;
  r.phase = SUSTAIN;
  r.keyOff();
  const release = (run(r, () => r.level <= DB60) * 100) / 60;
  return {
    attack: timecents(attack),
    decay: timecents(decay),
    sustain,
    release: timecents(release),
  };
}

/**
 * Lays out a sample for SoundFont players: a loop starting 8+ points in, 32+ points long, then 8
 * wrapped points.
 */
export function layoutSample(
  pcm: Int16Array,
  loopStart: number,
): {data: Int16Array; ls: number; le: number} {
  const n = pcm.length;
  if (loopStart < 0 || loopStart >= n)
    return {data: pcm, ls: n >= 48 ? 8 : 0, le: n >= 48 ? n - 8 : n};
  const period = n - loopStart;
  let ls = loopStart;
  let le = n;
  while (ls < 8) {
    ls += period;
    le += period;
  }
  while (le - ls < 32) le += period;
  const data = new Int16Array(le + 8);
  for (let i = 0; i < data.length; i++)
    data[i] = i < n ? pcm[i] : pcm[loopStart + ((i - loopStart) % period)];
  return {data, ls, le};
}

class W {
  private a: number[] = [];
  u8(...v: number[]) {
    for (const x of v) this.a.push(x & 0xff);
    return this;
  }
  u16(v: number) {
    return this.u8(v, v >> 8);
  }
  u32(v: number) {
    return this.u8(v, v >> 8, v >> 16, v >>> 24);
  }
  name(s: string, n = 20) {
    const b = [...s].map((c) => (c.charCodeAt(0) < 128 ? c.charCodeAt(0) : 63)).slice(0, n - 1);
    return this.u8(...b, ...Array.from({length: n - b.length}, () => 0));
  }
  get bytes() {
    return new Uint8Array(this.a);
  }
}

function chunk(id: string, ...parts: Uint8Array[]): Uint8Array {
  const len = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(8 + len + (len & 1));
  for (let i = 0; i < 4; i++) out[i] = id.charCodeAt(i);
  new DataView(out.buffer).setUint32(4, len, true);
  let p = 8;
  for (const x of parts) {
    out.set(x, p);
    p += x.length;
  }
  return out;
}
const fourcc = (s: string) => new Uint8Array([...s].map((c) => c.charCodeAt(0)));
const list = (type: string, ...parts: Uint8Array[]) => chunk("LIST", fourcc(type), ...parts);
/** Zero-terminated ASCII, padded to an even length. */
const zstr = (s: string) => new W().name(s, s.length + 1 + ((s.length + 1) & 1)).bytes;

interface SampleRec {
  id: number;
  start: number;
  end: number;
  loop: number;
}
type Zone = [Tone, SampleRec];
type EnvCache = Map<string, ReturnType<typeof envelopeGens>>;

/** A program's tones that have a sample and a key range. */
function zonesOf(p: Program, sampleFor: (vag: number) => SampleRec | null): Zone[] {
  const zones: Zone[] = [];
  for (const t of p.tones) {
    const s = sampleFor(t.vag);
    if (s && t.min <= t.max) zones.push([t, s]);
  }
  return zones;
}

/** The instrument generators of one zone, in the order the file lists them. */
function zoneGens(
  [t, s]: Zone,
  p: Program,
  bank: Bank,
  linear: boolean | undefined,
  envCache: EnvCache,
): [number, number][] {
  let amp = (t.vol / 127) * (p.mvol / 127) * (bank.mvol / 127);
  if (!linear) amp *= amp;
  const key = t.adsr1 + ":" + t.adsr2;
  let env = envCache.get(key);
  if (!env) envCache.set(key, (env = envelopeGens(t.adsr1, t.adsr2)));
  return [
    [KEY_RANGE, clamp(t.min, 0, 127) | (clamp(t.max, 0, 127) << 8)],
    [ATTENUATION, amp > 0 ? clamp(Math.round(-200 * Math.log10(amp)), 0, 1440) : 1440],
    [PAN, clamp(Math.round(((t.pan - 64 + (p.mpan - 64)) * 500) / 64), -500, 500)],
    [ATTACK_ENV, env.attack],
    [DECAY_ENV, env.decay],
    [SUSTAIN_ENV, env.sustain],
    [RELEASE_ENV, env.release],
    [FINE_TUNE, Math.round((t.shift * 100) / 128)],
    [SAMPLE_MODES, s.loop >= 0 ? 1 : 0],
    [ROOT_KEY, clamp(t.center, 0, 127)],
    [SAMPLE_ID, s.id],
  ];
}

/**
 * Converts a sound bank to a SoundFont 2 file. Program n becomes preset n in bank 0, and again in
 * bank 128 for MIDI channel 10.
 */
export function bankToSf2(bank: Bank, o: Sf2Options = {}): Uint8Array {
  const name = o.name || bank.name || "PlayStation bank";
  const samples = new Map<number, SampleRec>();
  const pcm: Int16Array[] = [];
  let pos = 0;
  const shdr = new W();
  const sampleFor = (vag: number) => {
    const got = samples.get(vag);
    if (got) return got;
    const start = bank.vagOffsets[vag];
    const size = bank.vagSizes[vag];
    if (start === undefined || !size) return null;
    const s = decodeSample(bank.vb, start, size);
    if (s.pcm.length < 2) return null;
    const {data, ls, le} = layoutSample(s.pcm, s.loopStart);
    const rec = {id: samples.size, start: pos, end: pos + data.length, loop: s.loopStart};
    shdr
      .name("Sample " + sampleNo(vag))
      .u32(rec.start)
      .u32(rec.end)
      .u32(rec.start + ls)
      .u32(rec.start + le)
      .u32(RATE)
      .u8(60, 0)
      .u16(0)
      .u16(1);
    pcm.push(data, new Int16Array(46));
    pos += data.length + 46;
    samples.set(vag, rec);
    return rec;
  };

  const inst = new W(),
    ibag = new W(),
    igen = new W();
  let ibagCount = 0,
    igenCount = 0,
    instCount = 0;
  const gen = (w: W, op: number, amount: number) => w.u16(op).u16(amount & 0xffff);
  const programs: {index: number; inst: number}[] = [];
  const envCache: EnvCache = new Map();
  bank.programs.forEach((p: Program | null, index) => {
    if (!p || index > 127) return;
    const zones = zonesOf(p, sampleFor);
    if (zones.length === 0) return;
    inst.name("Program " + index).u16(ibagCount);
    for (const zone of zones) {
      ibag.u16(igenCount).u16(0);
      ibagCount++;
      const gens = zoneGens(zone, p, bank, o.linear, envCache);
      for (const [op, v] of gens) gen(igen, op, v);
      igenCount += gens.length;
    }
    programs.push({index, inst: instCount++});
  });
  inst.name("EOI").u16(ibagCount);
  ibag.u16(igenCount).u16(0);
  igen.u32(0);
  shdr.name("EOS").u32(0).u32(0).u32(0).u32(0).u32(0).u8(0, 0).u16(0).u16(0);

  const phdr = new W(),
    pbag = new W(),
    pgen = new W();
  let bag = 0;
  for (const bankNo of [0, 128])
    for (const p of programs) {
      phdr
        .name("Program " + p.index)
        .u16(p.index)
        .u16(bankNo)
        .u16(bag)
        .u32(0)
        .u32(0)
        .u32(0);
      pbag.u16(bag).u16(0);
      gen(pgen, INSTRUMENT, p.inst);
      bag++;
    }
  phdr.name("EOP").u16(0).u16(0).u16(bag).u32(0).u32(0).u32(0);
  pbag.u16(bag).u16(0);
  pgen.u32(0);
  const noMods = new Uint8Array(10);

  const smpl = new Uint8Array(pos * 2);
  const sv = new DataView(smpl.buffer);
  let at = 0;
  for (const part of pcm) for (const x of part) sv.setInt16(at++ * 2, x, true);

  const info = list(
    "INFO",
    chunk("ifil", new W().u16(2).u16(1).bytes),
    chunk("isng", zstr("EMU8000")),
    chunk("INAM", zstr(name)),
    chunk("ISFT", zstr("psx-music")),
  );
  const pdta = list(
    "pdta",
    chunk("phdr", phdr.bytes),
    chunk("pbag", pbag.bytes),
    chunk("pmod", noMods),
    chunk("pgen", pgen.bytes),
    chunk("inst", inst.bytes),
    chunk("ibag", ibag.bytes),
    chunk("imod", noMods),
    chunk("igen", igen.bytes),
    chunk("shdr", shdr.bytes),
  );
  return chunk("RIFF", fourcc("sfbk"), info, list("sdta", chunk("smpl", smpl)), pdta);
}
