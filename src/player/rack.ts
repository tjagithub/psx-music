import {CHANNELS} from "./channel";
import type {Sequencer} from "./sequencer";
import type {RackEnv, RackSnapshot} from "./types";

/** What every unit does now on the sounding channels; songTick is a song tick in driver ticks. */
export function rackState(seqr: Sequencer, songTick = 1): RackSnapshot {
  const voices = seqr.spu.voices.filter((v) => v.on && v.tone && v.ch >= 0 && v.ch < CHANNELS);
  const live = [...new Set(voices.map((v) => v.ch))].sort((a, b) => a - b);
  const of = (ch: number) => voices.filter((v) => v.ch === ch);
  const envs = new Map<string, RackEnv>();
  for (const v of voices) {
    const key = v.adsr1 + ":" + v.adsr2;
    const e = envs.get(key) ?? {adsr1: v.adsr1, adsr2: v.adsr2, channels: [], level: 0};
    if (!e.channels.includes(v.ch)) e.channels.push(v.ch);
    e.level = Math.max(e.level, v.env.level / 32767);
    envs.set(key, e);
  }
  const rv = seqr.spu.reverb;
  return {
    reverb: {
      preset: rv.preset,
      depth: rv.depth,
      mode: seqr.reverbMode,
      channels: live.filter((ch) => voices.some((v) => v.ch === ch && v.reverb)),
    },
    lfos: live.flatMap((ch) => seqr.driver.lfos?.(ch, of(ch), songTick) ?? []),
    envs: [...envs.values()],
    slides: live.filter((ch) => seqr.driver.sliding?.(ch, of(ch))),
    slurs: Array.from({length: CHANNELS}, (_, c) => seqr.driver.slurs?.(c) ?? 0),
  };
}
