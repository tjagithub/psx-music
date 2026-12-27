import {describe, expect, test} from "bun:test";
import {
  CC,
  LFO,
  LFO_ON,
  LFO_TREM,
  NOTE_ON,
  type SeqEvent,
  type Sequence,
  SLUR,
} from "@psx/formats/seq";
import {Spu} from "@psx/spu/spu";
import {rackState} from "../src/player/rack";
import {rackPlan} from "../src/player/rack-plan";
import {Sequencer} from "../src/player/sequencer";
import type {Bank} from "../src/player/types";

const ev = (kind: number, a: number, b: number): SeqEvent => ({delta: 0, kind, ch: 0, a, b});
const seq = (...events: SeqEvent[]): Sequence => ({
  resolution: 48,
  tempo: 500000,
  beats: 4,
  events,
  byteLength: 0,
});

const tone = {
  min: 0,
  max: 127,
  vag: 0,
  vol: 127,
  pan: 64,
  center: 60,
  shift: 0,
  pbmin: 2,
  pbmax: 2,
};
const bank = {
  name: "t",
  mvol: 127,
  vagOffsets: [0],
  vagSizes: [32],
  vb: new Uint8Array(32),
  lfo: [Uint8Array.from({length: 64}, (_, i) => (i < 30 ? 255 : 0))],
  programs: [
    {mvol: 127, mpan: 64, tones: [{...tone, adsr1: 0x000f, adsr2: 0x1fc0, mode: 4, lfo: 0}]},
  ],
} as unknown as Bank;

describe("rack", () => {
  test("plans only the units, channels and envelopes the song uses", () => {
    expect(rackPlan(seq(), bank).units.map((u) => u.id)).toEqual(["reverb", "env"]);
    const tremolo = ev(LFO, LFO_TREM * 8 + LFO_ON, 1);
    const plan = rackPlan(seq(tremolo, ev(CC, 1, 64), ev(NOTE_ON, 60, 100), ev(SLUR, 0, 0)), bank);
    expect(plan.units.map((u) => u.id)).toEqual(["reverb", "env", "vib", "trem", "legato"]);
    expect(plan.units.every((u) => u.channels.join() === "0")).toBe(true);
    expect(plan.envs).toEqual([{adsr1: 0x000f, adsr2: 0x1fc0, channels: [0]}]);
  });

  test("reports a sounding note's vibrato, envelope and reverb send", () => {
    const s = new Sequencer(new Spu());
    s.load(null, bank);
    s.control(0, 1, 64);
    s.noteOn(0, 60, 100);
    const r = rackState(s);
    expect(r.lfos.map((l) => [l.kind, l.ch, l.period])).toEqual([["vib", 0, 15]]);
    expect(r.lfos[0].depth).toBeGreaterThan(0);
    expect(r.envs.map((e) => [e.adsr1, e.channels])).toEqual([[0x000f, [0]]]);
    expect(r.reverb.channels).toEqual([0]);
  });
});
