import {effect} from "@preact/signals-core";
import type {BankEntry, SongEntry, TrackEntry} from "../library/library";
import {REVERB_PRESETS} from "@psx/spu/presets";
import {fmtTime, h} from "./dom";
import type {Options, ReverbMode} from "../player/types";
import {type Bits, DEFAULT_FORMAT, type ExportFormat} from "../export/wav";
import {pickDir} from "../export/album";
import {MediaKeys} from "./media-keys";
import type {Session} from "./session";

export interface TransportEvents {
  play(): void;
  stop(): void;
  prev(): void;
  next(): void;
  seek(sec: number): void;
  /** Opens the bank board. */
  banks(): void;
  opts(o: Options): void;
  retime(loops: number, fade: number): void;
  exportWav(): void;
  exportMidi(): void;
  exportSf2(): void;
  exportStems(): void;
  exportAlbum(): void;
  exportNotes(): void;
}

const field = (label: string, el: HTMLElement) =>
  h("label", {class: "field"}, h("span", {}, label), el);
const FORMAT_KEY = "psx-music.export";

function loadFormat(): ExportFormat {
  try {
    return {...DEFAULT_FORMAT, ...JSON.parse(localStorage.getItem(FORMAT_KEY) ?? "{}")};
  } catch {
    return {...DEFAULT_FORMAT};
  }
}

/** The now-playing line's parts for a CD track, XA stream or voice clip. */
function trackDetails(t: TrackEntry): string[] {
  const x = t.xa;
  const v = t.vox;
  const s = t.exst;
  if (s)
    return [
      t.origin,
      "SPU-ADPCM stream",
      t.rate / 1000 + " kHz " + (s.channels === 4 ? "4 channels" : "stereo"),
      s.path,
      "stream " + s.id,
    ];
  if (v)
    return [
      t.origin,
      "MGS voice",
      t.rate / 1000 + " kHz " + (v.channels === 2 ? "stereo" : "mono"),
      v.path,
      ...(t.subtitle ? [t.subtitle] : []),
    ];
  if (x)
    return [
      t.origin,
      "XA-ADPCM",
      t.rate / 1000 + " kHz " + ((x.coding & 3) === 1 ? "stereo" : "mono"),
      x.path,
      "channel " + x.channel,
    ];
  return [
    t.origin,
    "CD audio",
    "44.1 kHz 16-bit stereo",
    t.chd ? "from CHD" : "streamed from the image",
    ...(t.guessed ? ["split at silences (no .cue)"] : []),
  ];
}

/** Play controls, seek bar, bank choice, loop/fade, reverb and export. */
export class Transport {
  readonly el = h("section", {class: "transport"});
  private playBtn = h("button", {class: "btn big", title: "Play / pause (Space)"}, "▶");
  private title = h("div", {class: "np-title"}, "Nothing loaded");
  private sub = h("div", {class: "np-sub"}, "Open a disc image or music files to begin");
  private timeEl = h("div", {class: "np-time"}, "0:00 / 0:00");
  private seekEl = h("input", {
    type: "range",
    min: 0,
    max: 1,
    step: 0.01,
    value: 0,
    class: "seek",
  });
  private bankBtn = h(
    "button",
    {class: "btn bank-btn", title: "Choose the sound bank"},
    "— none —",
  );
  private dragging = false;
  private keys: MediaKeys;
  autoNext = h("input", {type: "checkbox", checked: true});
  loops = h("input", {type: "number", min: 1, max: 16, value: 2, class: "num"});
  fade = h("input", {type: "number", min: 0, max: 60, value: 8, class: "num"});
  /** Sample rate, bit depth and stem channels for audio exports; kept in localStorage. */
  exportFormat: ExportFormat = loadFormat();

  constructor(ev: TransportEvents, session: Session) {
    this.keys = new MediaKeys(ev);
    const reverb = h(
      "select",
      {},
      ...REVERB_PRESETS.map((p, i) => h("option", {value: i, selected: i === 3}, p.name)),
    );
    const depth = h("input", {type: "range", min: 0, max: 1, step: 0.01, value: 0.375});
    const mode = h(
      "select",
      {title: "Which voices feed the reverb"},
      h("option", {value: "tone"}, "per tone flag"),
      h("option", {value: "all"}, "all voices"),
      h("option", {value: "off"}, "off"),
    );
    const vol = h("input", {type: "range", min: 0, max: 2, step: 0.01, value: 1});
    reverb.onchange = () => ev.opts({reverbType: Number(reverb.value)});
    depth.oninput = () => ev.opts({reverbDepth: Math.round(Number(depth.value) * 0x7fff)});
    // a song's game default shows in the controls too
    effect(() => {
      const {reverbType = 3, reverbDepth = 0x3000} = session.opts.value;
      reverb.value = String(reverbType);
      depth.value = String(reverbDepth / 0x7fff);
    });
    mode.onchange = () => ev.opts({reverbMode: mode.value as ReverbMode});
    vol.oninput = () => ev.opts({master: Number(vol.value)});
    const retime = () =>
      ev.retime(
        Math.max(1, Number(this.loops.value) || 1),
        Math.max(0, Number(this.fade.value) || 0),
      );
    this.loops.onchange = retime;
    this.fade.onchange = retime;
    this.bankBtn.onclick = () => ev.banks();
    this.playBtn.onclick = () => ev.play();
    this.seekEl.oninput = () => {
      this.dragging = true;
    };
    this.seekEl.onchange = () => {
      this.dragging = false;
      ev.seek(Number(this.seekEl.value));
    };
    const btn = (label: string, title: string, fn: () => void) =>
      h("button", {class: "btn", title, onclick: fn}, label);
    this.el.append(
      h(
        "div",
        {class: "tp-row"},
        btn("⏮", "Previous song (P)", ev.prev),
        this.playBtn,
        btn("⏹", "Stop", ev.stop),
        btn("⏭", "Next song (N)", ev.next),
        h("div", {class: "np"}, this.title, this.sub),
        this.timeEl,
      ),
      this.seekEl,
      h(
        "div",
        {class: "tp-row opts"},
        h("div", {class: "field"}, h("span", {}, "Bank"), this.bankBtn),
        field("Loops", this.loops),
        field("Fade s", this.fade),
        field("Reverb", reverb),
        field("Depth", depth),
        field("Send", mode),
        field("Volume", vol),
        field("Auto-next", this.autoNext),
        this.exportMenu(ev, btn),
      ),
    );
    effect(() => {
      void session.retimed.value;
      const c = session.current.value;
      if (c?.song) this.setSong(c.song, c.bank);
      else if (c?.track) this.setTrack(c.track);
    });
  }

  private exportMenu(
    ev: TransportEvents,
    btn: (label: string, title: string, fn: () => void) => HTMLButtonElement,
  ): HTMLElement {
    const f = this.exportFormat;
    const opt = (value: string | number, label: string, on: boolean) =>
      h("option", {value, selected: on}, label);
    const rate = h(
      "select",
      {},
      ...[44100, 48000, 96000].map((r) =>
        opt(
          r,
          (r / 1000).toFixed(1).replace(".0", "") + " kHz" + (r === 44100 ? " (PS1)" : ""),
          f.rate === r,
        ),
      ),
    );
    const bits = h(
      "select",
      {},
      opt(16, "16-bit", f.bits === 16),
      opt(24, "24-bit", f.bits === 24),
      opt(32, "32-bit float", f.bits === 32),
    );
    const stems = h(
      "select",
      {},
      opt("stereo", "stereo", !f.monoStems),
      opt("mono", "mono", f.monoStems),
    );
    const album = h(
      "select",
      {title: "Where the Album export saves its tracks"},
      opt("zip", "zip downloads", !f.albumFolder),
      opt("folder", "a folder…", !!f.albumFolder),
    );
    const save = () => {
      this.exportFormat = {
        rate: Number(rate.value),
        bits: Number(bits.value) as Bits,
        monoStems: stems.value === "mono",
        albumFolder: album.value === "folder",
      };
      try {
        localStorage.setItem(FORMAT_KEY, JSON.stringify(this.exportFormat));
      } catch {}
    };
    rate.onchange = bits.onchange = stems.onchange = album.onchange = save;
    const menu = h("details", {class: "export"});
    const run = (fn: () => void) => () => {
      menu.open = false;
      fn();
    };
    menu.append(
      h(
        "summary",
        {class: "btn", title: "Export the song as WAV, stems, MIDI or SoundFont"},
        "⤓ Export",
      ),
      h(
        "div",
        {class: "export-menu"},
        field("Rate", rate),
        field("Format", bits),
        field("Stems", stems),
        ...(pickDir ? [field("Album to", album)] : []),
        h("p", {class: "dim"}, "Loops and fade follow the player settings."),
        h(
          "div",
          {class: "export-btns"},
          btn("WAV", "Render the song to one WAV, without the muted channels", run(ev.exportWav)),
          btn(
            "Stems",
            "Render each channel to its own WAV (same length, with its share of reverb), saved as one zip",
            run(ev.exportStems),
          ),
          btn(
            "MIDI",
            "One track per channel, loops and fade as set in the player",
            run(ev.exportMidi),
          ),
          btn("Notes", "The song's notes as text, on the piano roll's bars", run(ev.exportNotes)),
          btn(
            "SF2",
            "The song's sound bank as a SoundFont, to play the MIDI with the real samples",
            run(ev.exportSf2),
          ),
          btn(
            "Album…",
            "Render every song the library lists (type in its filter to choose) as numbered, titled WAVs with a playlist. Sound effects and songs without a bank are skipped.",
            run(ev.exportAlbum),
          ),
        ),
      ),
    );
    menu.addEventListener("toggle", () => {
      if (menu.open)
        menu.classList.toggle("flip", menu.getBoundingClientRect().left + 250 > window.innerWidth);
    });
    document.addEventListener("click", (e) => {
      if (menu.open && !menu.contains(e.target as Node)) menu.open = false;
    });
    return menu;
  }

  private setSong(s: SongEntry, bank: BankEntry | null): void {
    const title = s.label + (s.title && s.title !== s.short ? " — " + s.title : "");
    this.title.textContent = title;
    this.title.title = s.name;
    this.sub.textContent = [
      s.origin,
      s.format,
      s.seq.events.length + " events",
      Math.round(60e6 / s.seq.tempo) + " bpm",
    ].join(" · ");
    this.seekEl.max = String(Math.max(1, s.timeline.duration));
    this.bankBtn.disabled = false;
    this.bankBtn.textContent = bank
      ? (bank.fit < 0.5 ? "⚠ " : "") + bank.label + (s.autoId === bank.id ? " (auto)" : "")
      : "— none —";
    this.keys.own = false;
    this.keys.show(title, s.origin);
  }

  private setTrack(t: TrackEntry): void {
    this.title.textContent = t.label;
    this.title.title = t.origin;
    this.sub.textContent = trackDetails(t).join(" · ");
    this.seekEl.max = String(Math.max(1, t.duration));
    this.bankBtn.disabled = true;
    this.bankBtn.textContent = "— CD audio —";
    this.keys.own = true;
    this.keys.show(t.label, t.origin);
  }

  update(time: number, duration: number, playing: boolean): void {
    this.playBtn.textContent = playing ? "⏸" : "▶";
    this.timeEl.textContent = fmtTime(time) + " / " + fmtTime(duration);
    if (!this.dragging) this.seekEl.value = String(time);
    this.keys.update(time, duration, playing);
  }
}
