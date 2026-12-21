import type {SongUse} from "@psx/scan/types";
import type {BankEntry, Library, Named, SongEntry, TrackEntry} from "../library/library";
import {fmtBytes, fmtTime, h} from "./dom";
import {type SerialInfo, serialInfo} from "../library/serials";
import {
  buildTree,
  type DirNode,
  type DiscNode,
  type FileNode,
  type Leaf,
  leafCount,
  SHORT_SEC,
  songsIn,
} from "./library-tree";
import {stageGroups} from "./stage-groups";
import {stageRows} from "./stage-rows";

const copiesNote = (c: string[]): string =>
  c.length
    ? "Identical copies merged here ("
      + c.length
      + "): "
      + c.slice(0, 4).join(", ")
      + (c.length > 4 ? ", …" : "")
    : "";

/** A song row's tooltip. */
function songTip(s: SongEntry, b: BankEntry | undefined): string {
  return [
    s.label,
    s.format + " in " + s.name,
    s.origin,
    b ? "Bank: " + b.label + (s.manual ? " (chosen by you)" : " (auto-matched)") : "No bank",
    copiesNote(s.copies),
    s.uses ? "Stages: " + s.uses.map((u) => u.stage + " (" + u.slot + ")").join(", ") : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** What a track is and where it comes from, for its tooltip. */
function trackWhat(t: TrackEntry): string {
  const x = t.xa;
  const v = t.vox;
  if (v)
    return (
      "MGS voice clip in "
      + v.path
      + ", "
      + (v.channels === 2 ? "stereo" : "mono")
      + ", "
      + t.rate / 1000
      + " kHz"
      + (t.subtitle ? "\n" + t.subtitle : "")
    );
  if (x)
    return (
      "XA-ADPCM in "
      + x.path
      + ", channel "
      + x.channel
      + " (file "
      + x.fileNo
      + "), "
      + t.rate / 1000
      + " kHz"
    );
  return (
    "Red Book audio, "
    + t.sectors
    + " sectors"
    + (t.guessed
      ? "\nNo .cue was loaded, so this track was split at silences: load the .cue too for exact tracks"
      : "")
  );
}

export type Pick = {kind: "song" | "bank" | "vag" | "track"; id: number};

/** Libraries with at most this many rows start with every fold open. */
const SMALL = 60;
const plural = (n: number, one: string): string => n + " " + one + (n === 1 ? "" : "s");
const count = (n: number): HTMLElement => h("span", {class: "count"}, n);
/** The serial table's line for a disc's tooltip, ending in a newline; empty when unknown. */
const aboutSerial = (i?: SerialInfo): string =>
  i?.name
    ? [
        i.game && i.game !== i.name ? i.name + " — " + i.game : i.name,
        i.type,
        i.regions?.join("/"),
        i.edition,
        i.developers && "developer: " + i.developers.join(", "),
        i.publishers && "publisher: " + i.publishers.join(", "),
      ]
        .filter(Boolean)
        .join(" · ") + "\n"
    : "";
const discName = (n: string): string => n.replace(/\.(bin|img|iso|chd|cue)$/i, "");

/**
 * Sidebar: a fold per disc, then its folders and files; CD audio, banks and samples get folds of
 * their own.
 */
export class LibraryView {
  readonly el = h("aside", {class: "library"});
  private filter = "";
  /** The filter as typed, for naming an album export. */
  query = "";
  /** Lists songs shorter than SHORT_SEC too. */
  showShort = false;
  private list = h("div", {class: "lib-lists"});
  private shortNote = h("span", {});
  private shortBox: HTMLLabelElement;
  private closed = new Set<string>();
  private touched = new Set<string>();
  private small = false;
  selected: Pick | null = null;
  playing = -1;
  onPick: (p: Pick) => void = () => {};

  constructor(private lib: Library) {
    const search = h("input", {
      type: "search",
      placeholder: "Filter…",
      class: "lib-filter",
      oninput: () => {
        this.query = search.value;
        this.filter = search.value.toLowerCase();
        this.render();
      },
    });
    const box = h("input", {
      type: "checkbox",
      onchange: () => ((this.showShort = box.checked), this.render()),
    });
    const tip =
      "Songs under " + SHORT_SEC + " s: sound effects, jingles, and pieces a game strings together";
    this.shortBox = h("label", {class: "lib-short", title: tip, hidden: true}, box, this.shortNote);
    this.el.append(search, this.shortBox, this.list);
  }

  private item(
    p: Pick,
    title: string,
    meta: string,
    tip: string,
    sub?: HTMLElement,
    tag?: string,
  ): HTMLElement {
    const sel = this.selected?.kind === p.kind && this.selected.id === p.id;
    const cls =
      "lib-item"
      + (sel ? " sel" : "")
      + ((p.kind === "song" || p.kind === "track") && p.id === this.playing ? " playing" : "");
    const metaEl = h(
      "span",
      {class: "lib-meta"},
      tag ? h("i", {class: "lib-kind"}, tag) : "",
      meta,
    );
    return h(
      "button",
      {class: cls, title: tip, onclick: () => this.onPick(p)},
      h("span", {class: "lib-row"}, h("span", {class: "lib-name"}, title), metaEl),
      sub ?? "",
    );
  }

  /** Whether the selected or playing row is among these. */
  private holds(leaves: Leaf[]): boolean {
    const on = (l: Leaf) =>
      (this.selected?.kind === l.kind && this.selected.id === l.e.id)
      || ((l.kind === "song" || l.kind === "track") && l.e.id === this.playing);
    return leaves.some(on);
  }
  private opens(leaves: Leaf[]): boolean {
    return this.small || this.holds(leaves);
  }

  /** A fold whose rows are built when it first opens. While filtering, every fold is open. */
  private fold(
    key: string,
    cls: string,
    head: (Node | string)[],
    body: () => HTMLElement[],
    open: boolean,
    tip = "",
  ): HTMLElement {
    const isOpen = this.filter ? true : this.touched.has(key) ? !this.closed.has(key) : open;
    const sum = h("summary", {title: tip}, ...head);
    const d = h("details", {class: cls, open: isOpen}, sum);
    let built = false;
    const build = () => {
      if (built || !d.open) return;
      built = true;
      d.append(...body());
    };
    build();
    d.addEventListener("toggle", build);
    // Only clicks count: <details> also fires 'toggle' when it is created open.
    sum.addEventListener("click", () => {
      this.touched.add(key);
      if (d.open) this.closed.add(key);
      else this.closed.delete(key);
    });
    return d;
  }

  private disc(d: DiscNode): HTMLElement {
    const key = "d:" + d.name;
    const name = discName(d.name);
    const tags = d.sources.find((s) => s.tags?.serial)?.tags;
    const dirs = [d.root, ...d.dirs];
    const songs = dirs.reduce((n, x) => n + x.songs, 0);
    const xa = dirs.reduce((n, x) => n + x.streams, 0);
    const serial = tags?.serial && !name.includes(tags.serial) ? tags.serial : "";
    const info = serialInfo(tags?.serial);
    const title =
      info?.name && !name.toLowerCase().includes(info.name.toLowerCase()) ? info.name : "";
    const sub = [
      title,
      info?.type && info.type !== "Game" ? info.type : "",
      serial,
      tags?.region,
      songs && plural(songs, "song"),
      xa && xa + " XA",
      d.cd.length && d.cd.length + " CD",
    ]
      .filter(Boolean)
      .join(" · ");
    const tip =
      aboutSerial(info)
      + d.sources
        .map(
          (s) =>
            s.name
            + " — "
            + (s.error
              ? "error: " + s.error
              : s.kind
                + ": "
                + [
                  plural(s.counts[0], "song"),
                  plural(s.counts[1], "bank"),
                  plural(s.counts[2], "sample"),
                  plural(s.tracks, "CD track"),
                  plural(s.xa, "XA stream"),
                  plural(s.voice, "voice clip"),
                ].join(", ")),
        )
        .join("\n");
    const sec = (k: string, title: string, files: FileNode[]) => {
      const all = files.flatMap((f) => f.leaves);
      return all.length
        ? [
            this.fold(
              key + k,
              "sec",
              [title, count(all.length)],
              () => this.fileRows(key + k, files),
              this.opens(all),
            ),
          ]
        : [];
    };
    const cdLeaves: Leaf[] = d.cd.map((e) => ({kind: "track", e}));
    const body = () => [
      ...d.sources
        .filter((s) => s.error)
        .map((s) => h("div", {class: "lib-err"}, s.name + ": " + s.error)),
      ...(leafCount(d) ? [] : [h("div", {class: "lib-none"}, "No music found")]),
      ...(d.cd.length
        ? [
            this.fold(
              key + "/cd",
              "sec",
              ["CD audio", count(d.cd.length)],
              () => d.cd.map((t) => this.trackRow(t, false)),
              this.opens(cdLeaves),
            ),
          ]
        : []),
      ...this.fileRows(key + "/", d.root.files),
      ...d.dirs.map((x) => this.dir(key, x)),
      ...sec("/banks", "Sound banks", d.banks),
      ...sec("/vags", "Samples", d.vags),
    ];
    return this.fold(
      key,
      "disc",
      [h("span", {class: "disc-name"}, name), sub ? h("span", {class: "disc-sub"}, sub) : ""],
      body,
      true,
      tip,
    );
  }

  private dir(key: string, x: DirNode): HTMLElement {
    const all = x.files.flatMap((f) => f.leaves);
    const sum = [x.songs && plural(x.songs, "song"), x.streams && x.streams + " XA"]
      .filter(Boolean)
      .join(" · ");
    const k = key + "/" + x.name;
    return this.fold(
      k,
      "dir",
      [x.name, h("span", {class: "lib-sum"}, sum)],
      () => this.fileRows(k, x.files),
      this.opens(all),
    );
  }

  /** A file with one item is a row named after the file; a file with several is a fold. */
  private fileRows(key: string, files: FileNode[]): HTMLElement[] {
    return files.map((f) =>
      f.leaves.length === 1
        ? this.leaf(f.leaves[0], undefined, !!f.path)
        : this.fold(
            key + "/" + f.path,
            "file",
            [f.title, count(f.leaves.length)],
            () => this.rows(key + "/" + f.path, f.leaves),
            this.opens(f.leaves),
            f.path,
          ),
    );
  }

  /**
   * Rows of one file. A set nests under its first entry when that entry is the set's song, else in
   * a closed fold.
   */
  private rows(key: string, list: Leaf[]): HTMLElement[] {
    const songs = list.flatMap((l) => (l.kind === "song" && l.e.uses ? [l.e] : []));
    if (songs.length) return this.stages(songs);
    const part = (l: Leaf) => (l.kind === "song" || l.kind === "track" ? l.e.part : undefined);
    const out: HTMLElement[] = [];
    for (let i = 0; i < list.length;) {
      const p = part(list[i]);
      let j = i + 1;
      while (p && j < list.length && part(list[j])?.set === p.set) j++;
      const set = list.slice(i, j);
      const head = list[i].e as SongEntry;
      if (!p || set.length === 1) out.push(this.leaf(list[i]));
      else if (p.name === p.set)
        out.push(
          this.leaf(list[i]),
          h("div", {class: "lib-parts"}, ...set.slice(1).map((x) => this.leaf(x, head))),
        );
      else
        out.push(
          this.fold(
            key + "/" + p.set,
            "set",
            [p.set, count(set.length)],
            () =>
              set.some((x) => x.kind === "track" && x.e.part?.call)
                ? this.calls(key + "/" + p.set, set)
                : set.map((x) => this.leaf(x, x.e as SongEntry)),
            this.holds(set),
          ),
        );
      i = j;
    }
    return out;
  }

  /** Songs shared between stages: stages with the same set, and lines for the common songs. */
  private stages(songs: SongEntry[]): HTMLElement[] {
    const groups = stageGroups(songs);
    // a filter that names a stage shows that stage, not every stage sharing its songs
    const named = groups.filter(
      (g) => this.filter && g.stages.some((s) => s.toLowerCase().includes(this.filter)),
    );
    return stageRows(named.length ? named : groups, this.playing, ({song, slot}) =>
      this.songRow(song, {short: "Song " + slot}),
    );
  }

  /** Clips of one codec frequency, folded per call (runs of the same call). */
  private calls(key: string, list: Leaf[]): HTMLElement[] {
    const call = (l: Leaf) => (l.kind === "track" ? l.e.part?.call : undefined);
    const out: HTMLElement[] = [];
    for (let i = 0; i < list.length;) {
      const c = call(list[i]);
      let j = i + 1;
      while (c && j < list.length && call(list[j]) === c) j++;
      const run = list.slice(i, j);
      out.push(
        c && run.length > 1
          ? this.fold(
              key + "/" + c,
              "set",
              [c, count(run.length)],
              () => run.map((x) => this.leaf(x)),
              this.holds(run),
            )
          : this.leaf(list[i]),
      );
      i = j;
    }
    return out;
  }

  /** Label: name the row after its file too (it stands alone in a folder). */
  private leaf(l: Leaf, under?: SongEntry, label = false): HTMLElement {
    if (l.kind === "song") {
      const short = label ? l.e.label : under && l.e.part ? l.e.part.name : l.e.short;
      return this.songRow(l.e, {short});
    }
    if (l.kind === "track") return this.trackRow(l.e, label);
    if (l.kind === "bank") return this.bankRow(l.e, label);
    return this.item(
      {kind: "vag", id: l.e.id},
      label ? l.e.label : l.e.short,
      l.e.rate + " Hz",
      l.e.name,
    );
  }

  /** The bank shows under a song only when there is none or you chose it; the tooltip names it. */
  private songRow(s: SongEntry, {short}: {short: string}): HTMLElement {
    const b: BankEntry | undefined = this.lib.bank(s.bankId);
    const title = s.title && s.title !== s.short ? short + " — " + s.title : short;
    const tip = songTip(s, b);
    const sub =
      b && !s.manual
        ? undefined
        : h(
            "span",
            {class: "lib-bank" + (b ? "" : " none") + (s.manual ? " manual" : "")},
            b ? "♪ " + b.label : "no bank",
          );
    return this.item({kind: "song", id: s.id}, title, fmtTime(s.timeline.duration), tip, sub);
  }

  private trackRow(t: TrackEntry, label: boolean): HTMLElement {
    const what = trackWhat(t);
    const time = (t.guessed || t.estimated ? "≈ " : "") + fmtTime(t.duration);
    return this.item(
      {kind: "track", id: t.id},
      label ? t.label : t.short,
      time,
      t.label + "\n" + what,
      undefined,
      t.xa ? "XA" : t.vox ? "VOX" : undefined,
    );
  }

  private bankRow(b: BankEntry, label: boolean): HTMLElement {
    const n = b.programs.filter(Boolean).length;
    const used = this.lib.songs.filter((s) => s.bankId === b.id).length;
    const warn = b.fit < 0.5 ? "⚠ " : "";
    const tip = [
      b.label,
      b.format + " in " + b.name,
      b.origin,
      "Samples: "
        + (b.vbFrom === "inline" ? "after the header" : b.vbFrom)
        + " (fit "
        + Math.round(b.fit * 100)
        + "%)",
      b.role ? "Looks like " + b.role + " (from its name)" : "",
      used + " song(s) use it",
      copiesNote(b.copies),
    ]
      .filter(Boolean)
      .join("\n");
    return this.item(
      {kind: "bank", id: b.id},
      warn + (label ? b.label : b.short),
      (b.role ? b.role + " · " : "") + n + "p · " + fmtBytes(b.vb.length),
      tip,
    );
  }

  private match = (e: Named & {name: string; title?: string; uses?: SongUse[]}) =>
    !this.filter
    || [e.label, e.group, e.name, e.shelf, e.title ?? "", ...(e.uses?.map((u) => u.stage) ?? [])]
      .join(" ")
      .toLowerCase()
      .includes(this.filter);

  private tree() {
    return buildTree(this.lib, {
      match: this.match,
      showShort: this.showShort,
      filtering: !!this.filter,
    });
  }

  /** The songs the sidebar lists, in its order. */
  visibleSongs(): SongEntry[] {
    return songsIn(this.tree().discs);
  }

  render(): void {
    const {discs, short} = this.tree();
    this.small = discs.reduce((n, d) => n + leafCount(d), 0) <= SMALL;
    this.shortBox.hidden = !short;
    this.shortNote.textContent = "Show clips under " + SHORT_SEC + " s (" + short + ")";
    this.list.replaceChildren(...discs.map((d) => this.disc(d)));
  }
}
