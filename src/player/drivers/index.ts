import {ADSR, GLIDE, LFO, type Sequence, SLUR} from "@psx/formats/seq";
import {type Desk, SoundDriver} from "../driver";
import type {Bank} from "../types";
import {AadDriver} from "./aad";
import {EventDriver} from "./event";
import {KcetDriver} from "./kcet";
import {SssDriver} from "./sss";

const EVENTS = new Set([ADSR, GLIDE, LFO, SLUR]);

/** The driver a song needs, by what it and its bank hold and not by the game it is from. */
export function driverFor(desk: Desk, seq: Sequence | null, bank: Bank | null): SoundDriver {
  const song = seq ?? {};
  if (seq?.kcet) return new KcetDriver(desk, song);
  if (seq?.latched) return new AadDriver(desk, song);
  if (seq?.mono || seq?.panLevel || seq?.events.some((e) => EVENTS.has(e.kind)))
    return new EventDriver(desk, song);
  if (bank?.lfo) return new SssDriver(desk, song);
  return new SoundDriver(desk, song);
}
