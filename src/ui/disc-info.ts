import {type SerialInfo, serialInfo} from "../library/serials";
import type {DiscNode} from "../library/library-tree";
import {plural} from "../library/tracks";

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

const discTags = (d: DiscNode) => d.sources.find((s) => s.tags?.serial)?.tags;

function tally(d: DiscNode) {
  const dirs = [d.root, ...d.dirs];
  const songs = dirs.reduce((n, x) => n + x.songs, 0);
  const streams = dirs.reduce((n, x) => n + x.streams, 0);
  return [
    songs && plural(songs, "song"),
    streams && plural(streams, "stream"),
    d.cd.length && d.cd.length + " CD",
  ];
}

/** Letters and digits only, so "A - B" in a file name equals the title "A: B". */
const plain = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** The line under a disc's name: what the serial says and what was found. */
export function discSub(d: DiscNode, name: string): string {
  const tags = discTags(d);
  const serial = tags?.serial && !name.includes(tags.serial) ? tags.serial : "";
  const info = serialInfo(tags?.serial);
  const title = info?.name && !plain(name).includes(plain(info.name)) ? info.name : "";
  const kind = info?.type && info.type !== "Game" ? info.type : "";
  return [title, kind, serial, tags?.region, ...tally(d)].filter(Boolean).join(" · ");
}

function sourceLine(s: DiscNode["sources"][number]): string {
  if (s.error) return s.name + " — error: " + s.error;
  const counts = [
    plural(s.counts[0], "song"),
    plural(s.counts[1], "bank"),
    plural(s.counts[2], "sample"),
    ...[...s.tracks].map(([noun, n]) => plural(n, noun)),
  ];
  return s.name + " — " + s.kind + ": " + counts.join(", ") + (s.warning ? "\n⚠ " + s.warning : "");
}

export function discTip(d: DiscNode): string {
  return aboutSerial(serialInfo(discTags(d)?.serial)) + d.sources.map(sourceLine).join("\n");
}
