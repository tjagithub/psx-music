import {CC, type Sequence} from "@psx/formats/seq";
import {HANDLED_CC} from "../player/channel";
import aad from "../../data/drivers/crystal-aad.json";
import hmpk from "../../data/drivers/hmpk.json";
import hsyn from "../../data/drivers/sony-hsyn.json";
import kdt from "../../data/drivers/konami-kdt.json";
import mgs from "../../data/drivers/konami-mgs.json";
import mgs2 from "../../data/drivers/konami-mgs2.json";
import libsnd from "../../data/drivers/sony-libsnd.json";
import sss from "../../data/drivers/sony-sss.json";
import akao from "../../data/drivers/square-akao.json";
import fft from "../../data/drivers/square-fft.json";
import wess from "../../data/drivers/williams-wess.json";

export interface Effect {
  id: string;
  name: string;
  runs: "spu" | "driver";
  status: "played" | "partial" | "missing" | "unknown";
  evidence?: string;
  note?: string;
  /** Skipped events or controllers ("c4", "cc:20"): the card shows only for songs with one. */
  events?: string[];
}

export interface Driver {
  family: string;
  name: string;
  doc: string;
  effects: Effect[];
}

export const DRIVERS = [aad, hmpk, hsyn, kdt, mgs, mgs2, libsnd, sss, akao, fft, wess] as Driver[];

const effectsOf = (family: string): Effect[] =>
  DRIVERS.find((d) => d.family === family)?.effects ?? [];

/** How often a song sends each thing the player leaves out: parser skips and unhandled controllers. */
export function leftOut(family: string, seq: Sequence): Record<string, number> {
  const out = {...seq.skipped};
  for (const e of seq.events) {
    if (e.kind !== CC || HANDLED_CC.has(e.a)) continue;
    out["cc:" + e.a] = (out["cc:" + e.a] ?? 0) + 1;
  }
  // What a played effect claims is read by the parser, though the sequencer ignores it.
  for (const e of effectsOf(family))
    if (e.status === "played") for (const l of e.events ?? []) delete out[l];
  return out;
}

const times = (labels: string[], n: Record<string, number>): string =>
  labels.map((l) => l + " ×" + n[l]).join(", ");

/** What this song misses: its driver's gaps, then whatever it sends that no effect accounts for. */
export function driverGaps(family: string, seq: Sequence): Effect[] {
  const effects = effectsOf(family);
  const sent = leftOut(family, seq);
  const gaps = effects.flatMap((e) => {
    if (e.status === "played") return [];
    if (!e.events) return [e];
    const used = e.events.filter((l) => sent[l]);
    return used.length > 0 ? [{...e, note: e.note + " This song: " + times(used, sent) + "."}] : [];
  });
  const claimed = new Set(effects.flatMap((e) => e.events ?? []));
  const rest = Object.keys(sent)
    .filter((l) => !claimed.has(l))
    .sort((a, b) => sent[b] - sent[a]);
  if (rest.length === 0) return gaps;
  const note = "Sent by this song and not played: " + times(rest, sent) + ".";
  return [
    ...gaps,
    {id: "unhandled", name: "Unhandled events", runs: "driver", status: "unknown", note},
  ];
}
