import {type SerialInfo, serialInfo} from "../library/serials";
import type {DirNode, DiscNode} from "../library/library-tree";

export const plural = (n: number, one: string): string => n + " " + one + (n === 1 ? "" : "s");

/** The serial table's line for a disc's tooltip, ending in a newline; empty when unknown. */
const aboutSerial = (i?: SerialInfo): string =>
  i?.name
    ? [
        i.game && i.game !== i.name ? i.name + " — " + i.game : i.name,
        i.type,
        i.regions?.join("/"),
        i.edition,
        i.developers && "developer: " + i.developers.join(", "),
        i.publishers && "publisher: " + i.publishers.join(", "),
      ]
        .filter(Boolean)
        .join(" · ") + "\n"
    : "";

export const discName = (n: string): string => n.replace(/\.(bin|img|iso|chd|cue)$/i, "");

/** A count of streams: "3 XA", or "3 streams" for a PS2 game's. */
export const streamCount = (n: number, x: DirNode[]): string =>
  x.some((d) => d.files.some((f) => f.leaves.some((l) => l.kind === "track" && l.e.exst)))
    ? plural(n, "stream")
    : n + " XA";

const discTags = (d: DiscNode) => d.sources.find((s) => s.tags?.serial)?.tags;

function tally(d: DiscNode) {
  const dirs = [d.root, ...d.dirs];
  const songs = dirs.reduce((n, x) => n + x.songs, 0);
  const xa = dirs.reduce((n, x) => n + x.streams, 0);
  return [
    songs && plural(songs, "song"),
    xa && streamCount(xa, dirs),
    d.cd.length && d.cd.length + " CD",
  ];
}

/** The line under a disc's name: what the serial says and what was found. */
export function discSub(d: DiscNode, name: string): string {
  const tags = discTags(d);
  const serial = tags?.serial && !name.includes(tags.serial) ? tags.serial : "";
  const info = serialInfo(tags?.serial);
  const title =
    info?.name && !name.toLowerCase().includes(info.name.toLowerCase()) ? info.name : "";
  const kind = info?.type && info.type !== "Game" ? info.type : "";
  return [title, kind, serial, tags?.region, ...tally(d)].filter(Boolean).join(" · ");
}

function sourceLine(s: DiscNode["sources"][number]): string {
  if (s.error) return s.name + " — error: " + s.error;
  const counts = [
    plural(s.counts[0], "song"),
    plural(s.counts[1], "bank"),
    plural(s.counts[2], "sample"),
    plural(s.tracks, "CD track"),
    plural(s.xa, "XA stream"),
    plural(s.voice, "voice clip"),
    ...(s.streams ? [plural(s.streams, "stream")] : []),
  ];
  return s.name + " — " + s.kind + ": " + counts.join(", ") + (s.warning ? "\n⚠ " + s.warning : "");
}

export function discTip(d: DiscNode): string {
  return aboutSerial(serialInfo(discTags(d)?.serial)) + d.sources.map(sourceLine).join("\n");
}
