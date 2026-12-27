import type {SongEntry} from "../library/library";
import {h} from "./dom";
import {siblings} from "../library/stage-groups";

/** A button shows only the pattern of a title that ends in one; other names stay whole. */
const short = (name = ""): string => /~(Alert|Evasion|Caution)~$/.exec(name)?.[1] ?? name;

/** Buttons for the versions of a stage's music, for games that switch between them. */
export class Patterns {
  readonly el = h("div", {class: "patterns", hidden: true});
  /** `keep`: both versions have the same length, so play goes on from the same place. */
  onPick: (song: SongEntry, keep: boolean) => void = () => {};
  private stage?: string;

  setSong(song: SongEntry | null, songs: SongEntry[]): void {
    const set = song && siblings(song, songs, this.stage);
    this.stage = set?.stage;
    this.el.hidden = !set || set.rows.length < 2;
    if (!song || !set) return void this.el.replaceChildren();
    this.el.replaceChildren(
      h("span", {class: "dim"}, set.place ? set.stage + " · " + set.place : set.stage),
      ...set.rows.map((r) => {
        const keep = Math.abs(r.song.timeline.duration - song.timeline.duration) < 0.05;
        const cls = r.song === song ? "btn sel" : "btn";
        const onclick = () => this.onPick(r.song, keep);
        return h("button", {class: cls, title: r.name, onclick}, short(r.name));
      }),
    );
  }
}
