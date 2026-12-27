import type {SongEntry} from "../library/library";

export interface StageRow {
  song: SongEntry;
  slot: number;
  /** What the game calls the song in these stages. */
  name?: string;
}
/** Stages that have the same songs in the same slots. */
export interface StageGroup {
  stages: string[];
  rows: StageRow[];
  /** The part of the game they are in, if the game has parts. */
  part?: string;
  /** Where in the game they are, if that is known. */
  places: string[];
}

type Slots = Map<number, SongEntry>;

function byStage(songs: SongEntry[]): Map<string, Slots> {
  const stages = new Map<string, Slots>();
  for (const song of songs)
    for (const {stage, slot} of song.uses ?? []) {
      const slots = stages.get(stage) ?? new Map<number, SongEntry>();
      stages.set(stage, slots.set(slot, song));
    }
  return stages;
}

const nameIn = (song: SongEntry, stage: string, slot: number): string | undefined =>
  song.uses?.find((u) => u.stage === stage && u.slot === slot)?.name;

/** The songs of a stage that go with `song`, its own first; stays on `last` if that has it. */
export function siblings(
  song: SongEntry,
  songs: SongEntry[],
  last?: string,
): {stage: string; place?: string; rows: StageRow[]} | null {
  const here = songs.filter((s) => s.origin === song.origin);
  const shares = here
    .flatMap((s) => s.uses ?? [])
    .find(
      (u) => u.stage === last && song.uses?.some((x) => x.stage === u.with && x.list === u.list),
    );
  const use = song.uses?.find((u) => u.stage === last) ?? shares ?? song.uses?.[0];
  if (!use?.name) return null;
  const rowsOf = (stage: string): StageRow[] =>
    here
      .flatMap((s) => {
        const u = s.uses?.find((x) => x.stage === stage && x.list === use.list);
        return u ? [{song: s, slot: u.slot, name: u.name}] : [];
      })
      .sort((a, b) => a.slot - b.slot);
  const rows = [...rowsOf(use.stage), ...(use.with ? rowsOf(use.with) : [])];
  return {stage: use.stage, place: use.place, rows};
}

/** The part or place of each stage, in the order of the songs. */
const known = (songs: SongEntry[], what: "part" | "place"): Map<string, string> =>
  new Map(
    songs
      .flatMap((s) => s.uses ?? [])
      .flatMap((u) => (u[what] ? [[u.stage, u[what]] as const] : [])),
  );

function collapse(stages: Map<string, Slots>): {stages: string[]; slots: [number, SongEntry][]}[] {
  const groups = new Map<string, {stages: string[]; slots: [number, SongEntry][]}>();
  for (const name of [...stages.keys()].sort((a, b) =>
    a.localeCompare(b, undefined, {numeric: true}),
  )) {
    const slots = [...stages.get(name)!].sort((a, b) => a[0] - b[0]);
    const key = slots.map(([n, s]) => n + ":" + s.id).join();
    const group = groups.get(key) ?? {stages: [], slots};
    groups.set(key, group);
    group.stages.push(name);
  }
  return [...groups.values()];
}

export function stageGroups(songs: SongEntry[]): StageGroup[] {
  const parts = known(songs, "part");
  const places = known(songs, "place");
  const order = [...new Set(parts.values())];
  const groups = collapse(byStage(songs)).map((g): StageGroup => ({
    stages: g.stages,
    rows: g.slots.map(([slot, song]) => ({song, slot, name: nameIn(song, g.stages[0], slot)})),
    part: parts.get(g.stages[0]),
    places: [...new Set(g.stages.flatMap((s) => places.get(s) ?? []))],
  }));
  const place = (g: StageGroup) => order.indexOf(g.part ?? "");
  return groups.sort((a, b) => place(a) - place(b));
}

/** The classes of one row's piece of a line that joins the rows in `at`; a lone row has no line. */
export function crossing(at: number[], row: number): string {
  if (at.length < 2 || row < at[0] || row > at.at(-1)!) return "lane";
  const cls = [
    "lane",
    row > at[0] ? "up" : "",
    row < at.at(-1)! ? "down" : "",
    at.includes(row) ? "dot" : "",
  ];
  return cls.filter(Boolean).join(" ");
}

/** The songs in the order the groups first show them. */
export const stageOrder = (songs: SongEntry[]): SongEntry[] => [
  ...new Set(stageGroups(songs).flatMap((g) => g.rows.map((r) => r.song))),
];
