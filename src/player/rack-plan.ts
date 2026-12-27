import {
  ADSR,
  CC,
  GLIDE,
  LFO,
  LFO_ON,
  NOTE_ON,
  PROGRAM,
  type SeqEvent,
  type Sequence,
  SLUR,
  TONE_EDIT,
} from "@psx/formats/seq";
import {ToneEdits} from "./kcet-tones";
import {freshAdsr, overrideAdsr} from "./adsr";
import {CHANNELS} from "./channel";
import {LFO_KINDS} from "./rack-wave";
import {songBank} from "./song-bank";
import type {Bank, RackPlan, UnitId} from "./types";

const ORDER: UnitId[] = ["reverb", "env", "vib", "trem", "pan", "rdm", "slide", "legato"];

interface Track {
  program: number;
  adsr: number[];
  mod: boolean;
  /** Has played a note on a tone with a vibrato wave. */
  wavy: boolean;
}

type Use = (u: UnitId, ch: number) => void;
type Envs = Map<string, {adsr1: number; adsr2: number; channels: Set<number>}>;

/** A note's tones: their envelopes, reverb sends and vibrato waves. */
function note(
  t: Track,
  {ch, a: key}: SeqEvent,
  bank: Bank | null,
  edits: ToneEdits,
  envs: Envs,
  use: Use,
): void {
  const prog = bank?.programs[t.program];
  for (const tone of prog ? edits.tones(prog) : []) {
    if (key < tone.min || key > tone.max || !bank?.vagSizes[tone.vag]) continue;
    const [adsr1, adsr2] = overrideAdsr(tone.adsr1, tone.adsr2, t.adsr);
    const id = adsr1 + ":" + adsr2;
    const env = envs.get(id) ?? {adsr1, adsr2, channels: new Set<number>()};
    envs.set(id, env);
    env.channels.add(ch);
    use("env", ch);
    use("reverb", ch);
    if (tone.lfo === undefined || !bank.lfo) continue;
    t.wavy = true;
    if (t.mod) use("vib", ch);
  }
}

/** Events that change what a channel's later notes get. */
function settings(t: Track, e: SeqEvent, use: Use): void {
  if (e.kind === PROGRAM) t.program = e.a;
  else if (e.kind === ADSR && e.a === 0) t.adsr.fill(-1);
  else if (e.kind === ADSR && e.a <= t.adsr.length) t.adsr[e.a - 1] = e.b;
  else if (e.kind === CC && e.a === 1) {
    t.mod = e.b > 0;
    if (t.mod && t.wavy) use("vib", e.ch);
  }
}

/** Events that are an effect by themselves. */
function effect(e: SeqEvent, use: Use): void {
  if (e.kind === LFO && (e.a & 7) === LFO_ON) use(LFO_KINDS[e.a >> 3][0], e.ch);
  else if (e.kind === GLIDE) use("slide", e.ch);
  else if (e.kind === SLUR) use("legato", e.ch);
}

/** The effects of a KCET song's controllers. */
const KCET_UNITS: Record<number, UnitId> = {
  2: "vib",
  5: "slide",
  14: "rdm",
  22: "vib",
  27: "trem",
  126: "legato",
};

/** Reads the whole song once: which units it uses, on which channels, with which envelopes. */
export function rackPlan(seq: Sequence, raw: Bank | null): RackPlan {
  const bank = raw && seq.instruments ? songBank(raw, seq.instruments) : raw;
  const used = new Map<UnitId, Set<number>>([
    ["reverb", new Set()],
    ["env", new Set()],
  ]);
  const use = (u: UnitId, ch: number): void => {
    used.set(u, (used.get(u) ?? new Set()).add(ch));
  };
  const envs: Envs = new Map();
  const tracks: Track[] = Array.from({length: CHANNELS}, () => ({
    program: 0,
    adsr: freshAdsr(),
    mod: false,
    wavy: false,
  }));

  const edits = new ToneEdits();
  for (const e of seq.events) {
    const t = tracks[e.ch];
    if (!t) continue;
    if (e.kind === NOTE_ON) note(t, e, bank, edits, envs, use);
    if (seq.kcet && e.kind === CC && e.b && KCET_UNITS[e.a]) use(KCET_UNITS[e.a], e.ch);
    if (e.kind === CC && e.a === 119) edits.restore();
    if (e.kind === TONE_EDIT) edits.edit(bank?.programs[t.program], e.a, e.b);
    settings(t, e, use);
    effect(e, use);
  }

  const sorted = (s: Set<number>): number[] => [...s].sort((a, b) => a - b);
  return {
    units: ORDER.filter((u) => used.has(u)).map((id) => ({
      id,
      channels: sorted(used.get(id) as Set<number>),
    })),
    envs: [...envs.values()].map((e) => ({...e, channels: sorted(e.channels)})),
  };
}
