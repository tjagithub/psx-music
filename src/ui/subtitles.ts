import type {FoundTrack} from "@psx/scan/cdda";
import {termParts} from "@psx/formats/mgs";
import {h} from "./dom";

type Cue = {at: number; dur: number; text: string};
const mmss = (s: number) => Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0");

/** One column of lines; the one being said is lit. */
class Lane {
  readonly el = h("div", {class: "sub-lane"});
  private rows: HTMLElement[] = [];
  private lit = -1;

  constructor(private readonly seek: (sec: number) => void) {}

  build(cues: Cue[]): void {
    this.lit = -1;
    this.rows = cues.map((c) =>
      h(
        "div",
        {class: "sub", onclick: () => this.seek(c.at)},
        h("span", {class: "sub-at"}, mmss(c.at)),
        h(
          "span",
          {class: "sub-text"},
          ...termParts(c.text).map((p) =>
            typeof p === "string" ? p : h("ruby", {}, p.base, h("rt", {}, p.reading)),
          ),
        ),
      ),
    );
    this.el.replaceChildren(...this.rows);
    this.el.hidden = cues.length === 0;
  }

  light(cues: Cue[], time: number): void {
    let now = -1;
    for (let i = 0; i < cues.length; i++) if (cues[i].at <= time) now = i;
    if (now >= 0 && time > cues[now].at + cues[now].dur) now = -1;
    if (now === this.lit) return;
    this.rows[this.lit]?.classList.remove("on");
    this.rows[now]?.classList.add("on");
    this.rows[now]?.scrollIntoView({block: "nearest", behavior: "smooth"});
    this.lit = now;
  }
}

/** A clip's subtitle tracks side by side with the lines being said lit. Click a line to jump. */
export class Subtitles {
  readonly el = h("section", {class: "subs"});
  private track: FoundTrack | undefined;
  private readonly main: Lane;
  private readonly alt: Lane;
  private readonly none = h("p", {class: "dim"}, "This track has no subtitles.");

  constructor(seek: (sec: number) => void) {
    this.main = new Lane(seek);
    this.alt = new Lane(seek);
    this.el.append(this.none, this.main.el, this.alt.el);
  }

  /** Rebuilds the lists when the track changes, and lights the lines at time. */
  update(track: FoundTrack | undefined, time: number): void {
    if (track !== this.track) {
      this.track = track;
      this.main.build(track?.cues ?? []);
      this.alt.build(track?.cuesAlt ?? []);
      this.none.hidden = !!(track?.cues?.length || track?.cuesAlt?.length);
    }
    this.main.light(track?.cues ?? [], time);
    this.alt.light(track?.cuesAlt ?? [], time);
  }
}
