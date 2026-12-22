import type {FoundTrack} from "@psx/scan/cdda";
import {h} from "./dom";

const mmss = (s: number) => Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0");

/** The lines a clip speaks, with the one being said lit. Click a line to jump to it. */
export class Subtitles {
  readonly el = h("section", {class: "subs"});
  private track: FoundTrack | undefined;
  private rows: HTMLElement[] = [];
  private lit = -1;

  constructor(private readonly seek: (sec: number) => void) {}

  /** Shows the track's lines (rebuilt only when the track changes) and lights the one at time. */
  update(track: FoundTrack | undefined, time: number): void {
    if (track !== this.track) this.build(track);
    const cues = track?.cues ?? [];
    let now = -1;
    for (let i = 0; i < cues.length; i++) if (cues[i].at <= time) now = i;
    if (now >= 0 && time > cues[now].at + cues[now].dur) now = -1;
    if (now === this.lit) return;
    this.rows[this.lit]?.classList.remove("on");
    this.rows[now]?.classList.add("on");
    this.rows[now]?.scrollIntoView({block: "center", behavior: "smooth"});
    this.lit = now;
  }

  private build(track: FoundTrack | undefined): void {
    this.track = track;
    this.lit = -1;
    const cues = track?.cues ?? [];
    this.rows = cues.map((c) =>
      h(
        "div",
        {class: "sub", onclick: () => this.seek(c.at)},
        h("span", {class: "sub-at"}, mmss(c.at)),
        h("span", {class: "sub-text"}, c.text),
      ),
    );
    this.el.replaceChildren(
      ...(this.rows.length ? this.rows : [h("p", {class: "dim"}, "This track has no subtitles.")]),
    );
  }
}
