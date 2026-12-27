import {effect} from "@preact/signals-core";
import {bankSongs, noteShare, padSections, songNotes} from "../library/bank-board";
import type {BankEntry, Library, SongEntry} from "../library/library";
import {h} from "./dom";
import type {Session} from "./session";

/** The bank choice for the playing song: a pad per bank, in groups by file. */
export class Banks {
  readonly el = h("section", {class: "banks"});
  private auto = h("button", {class: "btn", onclick: () => this.onAuto()}, "Auto");
  private none = h("button", {class: "btn", title: "Play without a bank"}, "None");
  private note = h("span", {class: "dim"});
  private filter = h("input", {type: "search", placeholder: "Filter banks…"});
  private board = h("div", {class: "pad-board"});
  private pads = new Map<number, HTMLElement>();
  private holds = new Map<number, BankEntry[]>();
  private song: SongEntry | null = null;
  private banks: BankEntry[] = [];
  private songs: SongEntry[] = [];
  /** The banks the board was built from, to keep its pads (and the focus) when only marks change. */
  private built = "";
  /** A bank was picked by hand; -1 for none. */
  onPick: (id: number) => void = () => {};
  /** Back to the automatic pick. */
  onAuto: () => void = () => {};

  constructor(
    private session: Session,
    lib: Library,
  ) {
    this.none.onclick = () => this.onPick(-1);
    this.filter.oninput = () => this.draw();
    this.el.append(
      h("div", {class: "banks-head"}, this.auto, this.none, this.filter, this.note),
      this.board,
    );
    effect(() => {
      void session.added.value;
      this.setSong(session.song, lib.banks, lib.songs);
    });
  }

  /** Sets the playing song (null for none or CD audio) and the banks and songs found so far. */
  private setSong(song: SongEntry | null, banks: BankEntry[], songs: SongEntry[]): void {
    this.song = song;
    this.banks = banks;
    this.songs = songs;
    if (this.session.tab.peek() === "banks") this.show();
  }

  /** Draws the board and scrolls to the current pad. */
  show(): void {
    this.draw();
    if (this.song) this.pads.get(this.song.bankId)?.scrollIntoView({block: "nearest"});
  }

  private draw(): void {
    const s = this.song;
    this.auto.disabled = this.none.disabled = !s;
    if (!s) {
      this.auto.classList.remove("on");
      this.none.classList.remove("on");
      this.built = "";
      this.pads.clear();
      this.holds.clear();
      this.board.replaceChildren();
      this.note.textContent = "Play a song to choose its bank. CD audio and movies use none.";
      return;
    }
    const sections = padSections(s, this.banks, this.filter.value);
    const ids = sections.flatMap((x) => x.groups.flatMap((g) => g.pads.map((p) => p.bank.id)));
    const key = ids.join();
    if (key !== this.built || ids.length === 0) {
      this.built = key;
      this.pads.clear();
      this.holds.clear();
      this.board.replaceChildren(
        ...sections.flatMap((x) => [
          x.title && h("h3", {}, x.title),
          h(
            "div",
            {class: "pad-groups"},
            ...x.groups.map((g) =>
              h(
                "div",
                {class: "pad-group"},
                h("div", {class: "pad-title", title: g.path}, g.title),
                h("div", {class: "pads"}, ...g.pads.map((p) => this.pad(p.bank, p.name, p.holds))),
              ),
            ),
          ),
        ]),
      );
    }
    this.mark(s);
  }

  private pad(b: BankEntry, name: string, holds: BankEntry[]): HTMLElement {
    const el = h(
      "button",
      {class: name.length > 3 ? "pad named" : "pad", onclick: () => this.onPick(b.id)},
      h("b", {}, name),
      h("small", {}),
      holds.length > 0 && h("i", {}, "+" + holds.length),
    );
    this.holds.set(b.id, holds);
    this.pads.set(b.id, el);
    return el;
  }

  /** Marks the current and automatic pads, and dims those that would drop notes of the song. */
  private mark(s: SongEntry): void {
    const notes = songNotes(s);
    const users = bankSongs(this.songs);
    let full = 0;
    for (const b of this.banks) {
      const el = this.pads.get(b.id);
      if (!el) continue;
      const share = noteShare(notes, b.programs);
      const holds = this.holds.get(b.id) ?? [];
      const ids = [b.id, ...holds.map((x) => x.id)];
      const songs = [...new Set(ids.flatMap((id) => users.get(id) ?? []))];
      const auto = ids.includes(s.autoId);
      const sel = ids.includes(s.bankId);
      if (share === 1) full++;
      el.classList.toggle("full", share === 1);
      el.classList.toggle("sel", sel);
      el.classList.toggle("auto", auto);
      el.style.setProperty("--share", String(share));
      el.setAttribute("aria-pressed", String(sel));
      el.title = padTip(b, share, auto, songs, holds);
      const small = el.querySelector("small");
      if (small) small.textContent = padNote(b, songs);
    }
    const auto = this.banks.find((b) => b.id === s.autoId);
    this.auto.classList.toggle("on", !s.manual);
    this.auto.title = auto ? "Use the automatic pick: " + auto.label : "No bank matched this song";
    this.none.classList.toggle("on", s.manual && s.bankId < 0);
    this.note.textContent =
      this.pads.size > 0
        ? full + " of " + this.pads.size + " banks play every note of this song"
        : this.filter.value
          ? "No bank matches the filter"
          : "No bank of this song's format was found";
  }
}

/** The songs a bank belongs to, or how many programs it has when no song picks it. */
function padNote(b: BankEntry, songs: string[]): string {
  const warn = b.fit < 0.5 ? "⚠ " : "";
  if (songs.length === 0) return warn + b.programs.filter(Boolean).length + "p";
  return warn + songs[0] + (songs.length > 1 ? " +" + (songs.length - 1) : "");
}

function padTip(
  b: BankEntry,
  share: number,
  auto: boolean,
  songs: string[],
  holds: BankEntry[],
): string {
  const pct = share > 0.99 ? "over 99" : String(Math.round(share * 100));
  return [
    b.label + (auto ? " (automatic pick)" : ""),
    b.programs.filter(Boolean).length
      + " programs, "
      + b.vagSizes.filter(Boolean).length
      + " samples",
    songs.length > 0
      ? "Automatic pick for "
        + songs.slice(0, 8).join(", ")
        + (songs.length > 8 ? " and " + (songs.length - 8) + " more" : "")
      : "No song picks it automatically",
    holds.length > 0 ? "Stands in for " + holds.map((x) => x.label).join(", ") : "",
    share === 1 ? "Plays every note of the song" : "Plays " + pct + "% of the song's notes",
    b.fit < 0.5 ? "⚠ Its sample data was not found: it will sound wrong" : "",
  ]
    .filter(Boolean)
    .join("\n");
}
