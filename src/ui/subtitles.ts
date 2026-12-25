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

  build(cues: Cue[], untimed = false): void {
    this.lit = -1;
    this.rows = cues.map((c) =>
      h(
        "div",
        untimed ? {class: "sub untimed"} : {class: "sub", onclick: () => this.seek(c.at)},
        untimed ? "" : h("span", {class: "sub-at"}, mmss(c.at)),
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

const LANG_KEY = "psx-subtitle-language";

/** The languages a track has, remembered between tracks and visits. */
class LanguagePick {
  readonly el = h("select", {class: "sub-lang", title: "Subtitle language", hidden: true});
  private wanted = localStorage.getItem(LANG_KEY) ?? "English";

  constructor(changed: () => void) {
    this.el.addEventListener("change", () => {
      this.wanted = this.el.value;
      localStorage.setItem(LANG_KEY, this.wanted);
      changed();
    });
  }

  /** Offers the track's languages and returns the lines to show. */
  cues(track: FoundTrack | undefined): Cue[] {
    const langs = track?.langs ?? {};
    const names = Object.keys(langs);
    this.el.hidden = names.length < 2;
    this.el.replaceChildren(...names.map((n) => h("option", {value: n}, n)));
    const now = names.includes(this.wanted) ? this.wanted : names[0];
    if (now) this.el.value = now;
    return langs[now] ?? track?.cues ?? [];
  }
}

/** A clip's subtitle tracks side by side with the lines being said lit. Click a line to jump. */
export class Subtitles {
  readonly el = h("section", {class: "subs"});
  private track: FoundTrack | undefined;
  private cues: Cue[] = [];
  private readonly lang = new LanguagePick(() => this.build());
  private readonly main: Lane;
  private readonly alt: Lane;
  private readonly none = h("p", {class: "dim"}, "This track has no subtitles.");

  constructor(seek: (sec: number) => void) {
    this.main = new Lane(seek);
    this.alt = new Lane(seek);
    this.el.append(this.lang.el, this.none, this.main.el, this.alt.el);
  }

  private build(): void {
    this.cues = this.lang.cues(this.track);
    this.main.build(this.cues, this.track?.untimed);
    this.alt.build(this.track?.cuesAlt ?? []);
    this.none.hidden = !!(this.cues.length || this.track?.cuesAlt?.length);
  }

  /** Rebuilds the lists when the track changes, and lights the lines at time. */
  update(track: FoundTrack | undefined, time: number): void {
    if (track !== this.track) {
      this.track = track;
      this.build();
    }
    if (!track?.untimed) this.main.light(this.cues, time);
    this.alt.light(track?.cuesAlt ?? [], time);
  }
}
