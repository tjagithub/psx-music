import {effect} from "@preact/signals-core";
import type {SongRegion} from "@psx/formats/seq";
import {sampleNo, type Tone} from "@psx/formats/vab";
import type {BankEntry, VagEntry} from "../library/library";
import {bankProgram, usedPrograms} from "../player/song-bank";
import {CH_STRIDE, type Snapshot, VOICE_STRIDE} from "../player/types";
import {fmtBytes, h, noteName} from "./dom";
import {Keyboard} from "./keyboard";
import {SampleView} from "./sampleview";
import type {Session} from "./session";

/** Bank browser: programs, tone layers, samples, ADSR, and a playable keyboard. */
export class Instruments {
  readonly el = h("section", {class: "inst"});
  readonly kb = new Keyboard();
  readonly sample = new SampleView();
  private head = h("div", {class: "inst-head"});
  private progs = h("div", {class: "progs"});
  private tones = h("div", {class: "tones"});
  private vagChips = h("div", {class: "vags"});
  private progBtns = new Map<number, HTMLElement>();
  private usedNote = h("span", {class: "dim"});
  /** The playing song's bank and the programs it plays: marked while that bank is shown. */
  private song: {
    bank: BankEntry;
    used: Set<number>;
    instruments?: Record<number, SongRegion[]>;
  } | null = null;
  private liveKey = "";
  bank: BankEntry | null = null;
  prog = -1;
  /** Keys the library's songs play each program of a bank at. */
  usageFor: (b: BankEntry) => Map<number, number[]> = () => new Map();
  private played = new Map<number, number[]>();
  onBank: (b: BankEntry | null) => void = () => {};
  onNote: (prog: number, note: number, on: boolean, vel: number) => void = () => {};

  constructor(session: Session) {
    this.kb.onNote = (note, on, vel) => this.prog >= 0 && this.onNote(this.prog, note, on, vel);
    this.el.append(
      this.head,
      h(
        "div",
        {class: "inst-body"},
        this.progs,
        h("div", {class: "inst-main"}, this.tones, this.vagChips, this.sample.el),
      ),
      h(
        "div",
        {class: "kb-wrap"},
        h("div", {class: "kb-hint"}, "Play: click keys, or Z–M / Q–P rows on your keyboard"),
        this.kb.el,
      ),
    );
    this.setBank(null);
    effect(() => {
      const c = session.current.value;
      this.setSong(c?.bank ?? null, c?.song?.timeline.notes, c?.song?.seq.instruments);
    });
  }

  setBank(b: BankEntry | null): void {
    this.bank = b;
    this.played = b ? this.usageFor(b) : new Map();
    this.onBank(b);
    if (!b) {
      this.head.replaceChildren(
        h("b", {}, "No bank selected"),
        h("span", {}, " — pick a sound bank in the sidebar"),
      );
      this.progs.replaceChildren();
      this.tones.replaceChildren();
      this.vagChips.replaceChildren();
      this.prog = -1;
      this.sample.show(null);
      return;
    }
    const hd = b;
    const n = hd.programs.filter(Boolean).length;
    const samples = hd.vagSizes.filter(Boolean).length;
    const vbNote =
      b.fit < 0.5
        ? " · ⚠ sample data not found — this bank will sound wrong"
        : b.vbFrom === "inline"
          ? ""
          : " · samples from " + b.vbFrom;
    this.head.replaceChildren(
      h("b", {title: b.name + " (" + b.origin + ")"}, b.label),
      h(
        "span",
        {},
        " · "
          + b.format
          + " · "
          + n
          + " programs · "
          + samples
          + " samples · "
          + fmtBytes(b.vb.length)
          + vbNote,
      ),
      this.usedNote,
    );
    this.progBtns.clear();
    hd.programs.forEach((p, i) => {
      if (!p) return;
      const label = p.tones.length + " tone" + (p.tones.length > 1 ? "s" : "");
      this.progBtns.set(
        i,
        h(
          "button",
          {class: "prog", onclick: () => this.setProgram(i)},
          "P" + i,
          h("small", {}, label),
        ),
      );
    });
    this.progs.replaceChildren(...this.progBtns.values());
    this.mark();
    this.vagChips.replaceChildren(
      h("span", {class: "lbl"}, "Samples"),
      ...hd.vagSizes.flatMap((sz, i) =>
        sz
          ? [
              h(
                "button",
                {class: "chip", title: fmtBytes(sz), onclick: () => this.showVag(i)},
                sampleNo(i),
              ),
            ]
          : [],
      ),
    );
    this.setProgram(hd.programs.findIndex(Boolean));
  }

  /** Sets the playing song (null for none): its bank and the programs its notes play. */
  private setSong(
    bank: BankEntry | null,
    notes: {prog: number; note: number}[] = [],
    instruments?: Record<number, SongRegion[]>,
  ): void {
    this.song = bank ? {bank, used: usedPrograms(notes, instruments), instruments} : null;
    this.mark();
  }

  /** True when the tab shows the playing song's bank, or no bank. */
  get following(): boolean {
    return !this.bank || this.bank === this.song?.bank;
  }

  /** Shows the playing song's bank, if it has one. */
  showSong(): void {
    const song = this.song;
    if (!song || this.bank === song.bank) return;
    this.setBank(song.bank);
    const first = [...this.progBtns.keys()].find((k) => song.used.has(k));
    if (first === undefined) return;
    this.setProgram(first);
    this.progBtns.get(first)?.scrollIntoView({block: "nearest"});
  }

  private mark(): void {
    const used = this.song && this.bank === this.song.bank ? this.song.used : null;
    for (const [k, b] of this.progBtns) {
      b.classList.toggle("used", !!used?.has(k));
      b.classList.remove("live");
      b.title = used?.has(k) ? "Used by the playing song" : "";
    }
    this.usedNote.textContent = used
      ? " · " + [...used].filter((k) => this.progBtns.has(k)).length + " used by the playing song"
      : "";
    this.liveKey = "";
  }

  setProgram(i: number): void {
    this.prog = i;
    for (const [k, b] of this.progBtns) b.classList.toggle("sel", k === i);
    const p = this.bank?.programs[i];
    if (!p || !this.bank) return;
    const hd = this.bank;
    const head = h(
      "tr",
      {},
      ...[
        "#",
        "Keys",
        "Root",
        "Fine",
        "Played",
        "Vol",
        "Pan",
        "Sample",
        "Size",
        "ADSR",
        "Rev",
        "Bend",
      ].map((t) => h("th", {}, t)),
    );
    const rows = p.tones.map((t, k) =>
      h(
        "tr",
        {onclick: () => this.showTone(k)},
        h("td", {}, k),
        h("td", {}, noteName(t.min) + "–" + noteName(t.max)),
        rootCell(t, this.tuning(i, t).oct),
        h("td", {}, t.shift),
        h(
          "td",
          {title: "Middle 90% of the keys songs play this tone at"},
          playedRange(this.keysOf(i, t)),
        ),
        h("td", {}, t.vol),
        h("td", {}, t.pan),
        h("td", {}, sampleNo(t.vag)),
        h("td", {}, fmtBytes(hd.vagSizes[t.vag] ?? 0)),
        h(
          "td",
          {class: "mono"},
          t.adsr1.toString(16).padStart(4, "0") + " " + t.adsr2.toString(16).padStart(4, "0"),
        ),
        h("td", {}, t.mode & 4 ? "✓" : ""),
        h("td", {}, t.pbmin + "/" + t.pbmax),
      ),
    );
    this.tones.replaceChildren(
      h("div", {class: "tones-title"}, "Program " + i + " · vol " + p.mvol + " · pan " + p.mpan),
      h("table", {}, h("thead", {}, head), h("tbody", {}, ...rows)),
    );
    this.showTone(0);
  }

  private keysOf(prog: number, t: {min: number; max: number}): number[] {
    return (this.played.get(prog) ?? []).filter((n) => n >= t.min && n <= t.max);
  }

  /**
   * The bank root plays a sample at 44.1 kHz; songs that play it octaves lower mean a sample stored
   * at a lower rate.
   */
  private tuning(prog: number, t: Tone): Tuning {
    const root = t.center - t.shift / 128;
    const keys = this.keysOf(prog, t);
    const oct =
      keys.length > 0 ? Math.max(-4, Math.min(2, Math.round((median(keys) - root) / 12))) : 0;
    return {root, oct, rate: Math.round(44100 * 2 ** oct), keys};
  }

  private slice(vag: number): Uint8Array | null {
    const hd = this.bank;
    if (!hd || !hd.vagSizes[vag]) return null;
    const off = hd.vagOffsets[vag];
    return hd.vb.subarray(off, off + hd.vagSizes[vag]);
  }

  private showTone(k: number): void {
    const t = this.bank?.programs[this.prog]?.tones[k];
    if (!t) return;
    [...this.tones.querySelectorAll("tbody tr")].forEach((r, i) =>
      r.classList.toggle("sel", i === k),
    );
    const data = this.slice(t.vag);
    if (!data) return;
    const tu = this.tuning(this.prog, t);
    this.sample.show({
      title: "Program " + this.prog + " · tone " + k + " · sample " + sampleNo(t.vag),
      data,
      rate: tu.rate,
      adsr: [t.adsr1, t.adsr2],
      detail: tuningNote(tu),
    });
  }

  /** The tone using a sample that songs play at the most keys. */
  private mainTone(vag: number): {prog: number; k: number; tu: Tuning} | undefined {
    let best: {prog: number; k: number; tu: Tuning} | undefined;
    for (const [prog, p] of (this.bank?.programs ?? []).entries()) {
      for (const [k, t] of (p?.tones ?? []).entries()) {
        if (t.vag !== vag) continue;
        const tu = this.tuning(prog, t);
        if (!best || tu.keys.length > best.tu.keys.length) best = {prog, k, tu};
      }
    }
    return best;
  }

  private showVag(vag: number): void {
    const data = this.slice(vag);
    if (!data) return;
    // tuned like the tone songs play it through most
    const best = this.mainTone(vag);
    const detail = best
      ? "Used by P" + best.prog + " tone " + best.k + " · " + tuningNote(best.tu)
      : "No program uses this sample";
    this.sample.show({
      title: (this.bank?.label ?? "") + " · sample " + sampleNo(vag),
      data,
      rate: best?.tu.rate ?? 44100,
      detail,
    });
  }

  showStandalone(v: VagEntry): void {
    this.setBank(null);
    this.head.replaceChildren(
      h("b", {title: v.name}, v.label),
      h("span", {}, " · standalone VAG · " + v.rate + " Hz"),
    );
    this.sample.show({title: v.label, data: v.data, rate: v.rate});
  }

  /**
   * Lights auditioned keys; while the song's bank is shown, also the programs sounding now and the
   * selected one's keys.
   */
  update(s: Snapshot | null): void {
    this.kb.lit.clear();
    const live = new Set<number>();
    if (s) this.lightVoices(s, live);
    const key = [...live].sort((a, b) => a - b).join();
    if (key !== this.liveKey) {
      this.liveKey = key;
      for (const [k, b] of this.progBtns) b.classList.toggle("live", live.has(k));
    }
    this.kb.draw();
  }

  /** Lights the keys of the sounding voices and collects the song's programs among them. */
  private lightVoices(s: Snapshot, live: Set<number>): void {
    const song = this.song && this.bank === this.song.bank ? this.song : null;
    for (let k = 0; k < 24; k++) {
      const o = k * VOICE_STRIDE;
      if (!s.voices[o]) continue;
      const ch = s.voices[o + 1];
      const note = s.voices[o + 2];
      if (ch === 16) this.kb.lit.set(note, s.voices[o + 3]);
      else if (song && s.playing) {
        const p = bankProgram(s.channels[ch * CH_STRIDE], note, song.instruments);
        live.add(p);
        if (p === this.prog && !this.kb.lit.has(note)) this.kb.lit.set(note, s.voices[o + 3] * 0.6);
      }
    }
  }
}

const median = (a: number[]): number => a.slice().sort((x, y) => x - y)[a.length >> 1];

interface Tuning {
  root: number;
  oct: number;
  rate: number;
  keys: number[];
}

function tuningNote({root, oct, rate, keys}: Tuning): string {
  const played =
    keys.length > 0 ? " · the game plays it around " + noteName(Math.round(median(keys))) : "";
  if (!oct) return "Root " + keyName(root) + " at 44100 Hz" + played;
  return (
    "Root "
    + keyName(root + 12 * oct)
    + " at "
    + rate
    + " Hz"
    + played
    + " · the bank root "
    + keyName(root)
    + " plays it at 44100 Hz"
  );
}

/** The root where songs play the tone; marked when that is octaves from the bank's root. */
function rootCell(t: Tone, oct: number): HTMLElement {
  if (!oct) return h("td", {}, noteName(t.center));
  const title =
    "Bank root "
    + noteName(t.center)
    + " plays the sample at 44.1 kHz; the game plays it "
    + Math.abs(oct)
    + (Math.abs(oct) > 1 ? " octaves " : " octave ")
    + (oct < 0 ? "lower" : "higher");
  return h("td", {class: "moved", title}, noteName(t.center + 12 * oct));
}

/** A fractional key as the nearest note and cents, e.g. G4 +6¢. */
function keyName(k: number): string {
  const n = Math.round(k);
  const c = Math.round((k - n) * 100);
  return noteName(n) + (c ? (c > 0 ? " +" : " −") + Math.abs(c) + "¢" : "");
}

/** The middle 90% of played keys as a range, or blank when no song plays them. */
function playedRange(keys: number[]): string {
  if (keys.length === 0) return "";
  const s = keys.slice().sort((x, y) => x - y);
  const lo = s[Math.floor(s.length * 0.05)];
  const hi = s[Math.min(s.length - 1, Math.floor(s.length * 0.95))];
  return lo === hi ? noteName(lo) : noteName(lo) + "–" + noteName(hi);
}
