import type {SongEntry} from "../library/library";
import {h} from "./dom";
import {crossing, type StageGroup, type StageRow} from "./stage-groups";

/** A line of the list: a group's heading, or one of its songs. */
type Line = {group: StageGroup; row?: StageRow};

const NAMED = 3;

const heading = (s: string[]): string =>
  s.length <= NAMED ? s.join(", ") : s[0] + ", " + s[1] + " … " + s.at(-1);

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
  const lines = groups.flatMap((group): Line[] => [
    {group},
    ...group.rows.map((row) => ({group, row})),
  ]);
  const songs = lines.map((l) => l.row?.song);
  const loaded = column(songs, "loaded");
  const hovered = column(songs, "hovered");
  loaded.show(playing);
  hovered.show(undefined);
  return lines.map(({group, row}, i) => {
    const body = row
      ? song(row)
      : h(
          "div",
          {class: "lib-stage", title: group.stages.join(", ")},
          h("span", {class: "lib-name"}, heading(group.stages)),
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
