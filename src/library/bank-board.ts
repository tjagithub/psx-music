import {bankProgram} from "../player/song-bank";
import type {BankEntry, SongEntry} from "./library";
import {foldBanks} from "./bank-fold";
import {fits} from "./pairing";

export interface Pad {
  bank: BankEntry;
  /** The bank's number in its file, or its archive entry name. */
  name: string;
  /** Banks this one can stand in for, which get no pad of their own. */
  holds: BankEntry[];
}
/** The banks of one container file. */
export interface PadGroup {
  title: string;
  path: string;
  pads: Pad[];
}
/** The files of one folder. */
export interface PadSection {
  title: string;
  groups: PadGroup[];
}
type SongNotes = Pick<SongEntry, "timeline" | "seq">;
interface NoteCount {
  prog: number;
  /** -1 when any key sounds: a song-defined instrument has its own key range. */
  note: number;
  count: number;
}

const baseName = (p: string): string => p.replace(/^.*[\\/]/, "");
const dirName = (p: string): string => p.replace(/[^\\/]*$/, "");

function padName(b: BankEntry): string {
  const n = b.short.match(/^Bank (\d+)/)?.[1];
  return n ?? (b.short === baseName(b.file || b.origin) ? "1" : b.short);
}

/** The file group a bank's pad goes in, made (with its folder section) when first met. */
function groupOf(
  sections: Map<string, PadSection>,
  groups: Map<string, PadGroup>,
  b: BankEntry,
  oneDisc: boolean,
): PadGroup {
  const dir = dirName(b.file);
  const title = oneDisc ? dir : b.origin + (dir ? " › " + dir : "");
  let s = sections.get(title);
  if (!s) sections.set(title, (s = {title, groups: []}));
  const key = b.origin + "\n" + b.file;
  let g = groups.get(key);
  if (!g) {
    g = {
      title: baseName(b.file) || "Outside the file system",
      path: b.file || b.origin,
      pads: [],
    };
    groups.set(key, g);
    s.groups.push(g);
  }
  return g;
}

/** The banks a song can use, as folder → file → pad, in library order. */
export function padSections(
  song: Pick<SongEntry, "family">,
  banks: BankEntry[],
  query = "",
): PadSection[] {
  const q = query.trim().toLowerCase();
  const usable = banks.filter((b) => fits(song, b));
  const oneDisc = new Set(usable.map((b) => b.origin)).size <= 1;
  const sections = new Map<string, PadSection>();
  const groups = new Map<string, PadGroup>();
  const folded = foldBanks(usable);
  const matches = (b: BankEntry) =>
    (b.label + " " + b.name + " " + b.origin).toLowerCase().includes(q);
  for (const b of usable) {
    const holds = folded.get(b.id);
    if (!holds || (q && ![b, ...holds].some(matches))) continue;
    const g = groupOf(sections, groups, b, oneDisc);
    g.pads.push({bank: b, name: padName(b), holds});
  }
  return [...sections.values()];
}

/** Bank id → the songs that pick it automatically, each name once, in name order. */
export function bankSongs(
  songs: Pick<SongEntry, "autoId" | "part" | "short">[],
): Map<number, string[]> {
  const out = new Map<number, Set<string>>();
  for (const s of songs) {
    if (s.autoId < 0) continue;
    const names = out.get(s.autoId) ?? new Set();
    out.set(s.autoId, names.add(s.part?.set ?? s.short));
  }
  const order = new Intl.Collator(undefined, {numeric: true}).compare;
  return new Map([...out].map(([id, names]) => [id, [...names].sort(order)]));
}

/** The distinct notes a song plays on its bank's programs, with how often each comes. */
export function songNotes(s: SongNotes): NoteCount[] {
  const out = new Map<string, NoteCount>();
  for (const n of s.timeline.notes) {
    const prog = bankProgram(n.prog, n.note, s.seq.instruments);
    if (prog < 0) continue;
    const note = s.seq.instruments?.[n.prog] ? -1 : n.note;
    const k = prog + ":" + note;
    const c = out.get(k);
    if (c) c.count++;
    else out.set(k, {prog, note, count: 1});
  }
  return [...out.values()];
}

/** The share of a song's notes that a bank has a tone for (1 for a song without notes). */
export function noteShare(notes: NoteCount[], programs: BankEntry["programs"]): number {
  let all = 0;
  let hit = 0;
  for (const {prog, note, count} of notes) {
    all += count;
    if (programs[prog]?.tones.some((t) => note < 0 || (note >= t.min && note <= t.max)))
      hit += count;
  }
  return all ? hit / all : 1;
}
