import type {SongEntry} from "../library/library";
import {h} from "./dom";
import type {StageGroup, StageRow} from "../library/stage-groups";

/** A line of the list: a part of the game, a group's heading, or one of its songs. */
type Line = {group: StageGroup; row?: StageRow; part?: string};

const NAMED = 3;

const heading = (s: string[]): string =>
  s.length <= NAMED ? s.join(", ") : s[0] + ", " + s[1] + " … " + s.at(-1);

/** The first places of a group; its tooltip has them all. */
const placesOf = (p: string[]): string =>
  p.length <= NAMED ? p.join(" / ") : p.slice(0, 2).join(" / ") + " …";

/** Stages and where they are. */
const headed = (stages: string, places: string): string =>
  places ? stages + " · " + places : stages;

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

/** A gutter column, which joins the rows of one song at a time. */
function column(songs: (SongEntry | undefined)[], cls: string) {
  const cells = songs.map(() => h("i"));
  const show = (id: number | undefined): void => {
    const at = songs.flatMap((s, i) => (s && s.id === id ? [i] : []));
    for (const [i, c] of cells.entries()) c.className = crossing(at, i) + " " + cls;
  };
  return {cells, show};
}

/** Lines join every place of the loaded song and of the one under the pointer. */
export function stageRows(
  groups: StageGroup[],
  playing: number,
  song: (row: StageRow) => HTMLElement,
): HTMLElement[] {
  const lines = groups.flatMap((group, i): Line[] => [
    ...(group.part && group.part !== groups[i - 1]?.part ? [{group, part: group.part}] : []),
    {group},
    ...group.rows.map((row) => ({group, row})),
  ]);
  const songs = lines.map((l) => l.row?.song);
  const loaded = column(songs, "loaded");
  const hovered = column(songs, "hovered");
  loaded.show(playing);
  hovered.show(undefined);
  return lines.map(({group, row, part}, i) => {
    const title = part && h("div", {class: "lib-part"}, part);
    const body = row
      ? song(row)
      : title
        || h(
          "div",
          {class: "lib-stage", title: headed(group.stages.join(", "), group.places.join(" / "))},
          h("span", {class: "lib-name"}, headed(heading(group.stages), placesOf(group.places))),
          group.stages.length > 1 ? h("span", {class: "count"}, String(group.stages.length)) : "",
        );
    if (row) {
      const id = row.song.id;
      body.onmouseenter = () => hovered.show(id === playing ? undefined : id);
      body.onmouseleave = () => hovered.show(undefined);
    }
    const lanes = h("span", {class: "lib-lanes"}, loaded.cells[i], hovered.cells[i]);
    return h("div", {class: "lib-lane-row"}, body, lanes);
  });
}
