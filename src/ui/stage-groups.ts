import type {SongEntry} from "../library/library";

export interface StageRow {
  song: SongEntry;
  slot: number;
}
/** Stages that have the same songs in the same slots. */
export interface StageGroup {
  stages: string[];
  rows: StageRow[];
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

function collapse(stages: Map<string, Slots>): {stages: string[]; slots: [number, SongEntry][]}[] {
  const groups = new Map<string, {stages: string[]; slots: [number, SongEntry][]}>();
  for (const name of [...stages.keys()].sort((a, b) => a.localeCompare(b))) {
    const slots = [...stages.get(name)!].sort((a, b) => a[0] - b[0]);
    const key = slots.map(([n, s]) => n + ":" + s.id).join();
    const group = groups.get(key) ?? {stages: [], slots};
    groups.set(key, group);
    group.stages.push(name);
  }
  return [...groups.values()];
}

export function stageGroups(songs: SongEntry[]): StageGroup[] {
  return collapse(byStage(songs)).map((g) => ({
    stages: g.stages,
    rows: g.slots.map(([slot, song]) => ({song, slot})),
  }));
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
