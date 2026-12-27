import "./style.css";
import "./rack.css";
import {Player} from "./audio/player";
import {fileSafe} from "./export/album";
import {AlbumExport} from "./ui/album-export";
import {ScanJobs} from "./ui/scan-jobs";
import {seqToMidi} from "./export/midi";
import {bankToSf2} from "./export/sf2";
import {gridOf, transcript} from "./export/transcript";
import {meterOf} from "@psx/formats/meter";
import {isCd} from "@psx/scan/cdda";
import {renderSong} from "./export/render";
import {encodeRender, encodeWav, pcmToFloat} from "./export/wav";
import {ZipWriter} from "./export/zip";
import type {ExportFormat} from "./export/wav";
import {driverGaps} from "./library/drivers";
import {Library, type SongEntry} from "./library/library";
import {loadSerials} from "./library/serials";
import {playedKeys} from "./player/song-bank";
import {rackPlan} from "./player/rack-plan";
import type {Options, Snapshot} from "./player/types";
import {ScanClient} from "./scan/client";
import type {FileFound, ScanEvent} from "./scan/plan";
import {Banks} from "./ui/banks";
import {Channels} from "./ui/channels";
import {download, fmtTime, h} from "./ui/dom";
import {droppedFiles} from "./ui/files";
import {Instruments} from "./ui/instruments";
import {keyToNote} from "./ui/keyboard";
import {LibraryView} from "./ui/library-view";
import {Patterns} from "./ui/patterns";
import {PianoRoll} from "./ui/pianoroll";
import {Rack} from "./ui/rack";
import {Spectrogram} from "./ui/spectrogram";
import {Subtitles} from "./ui/subtitles";
import {Sunburst} from "./ui/sunburst";
import {Transport} from "./ui/transport";
import {CdDeck} from "./ui/cd-deck";
import {VoiceScopes} from "./ui/voices";
import {isEffect} from "./ui/library-tree";

const player = new Player();
const lib = new Library();
const libView = new LibraryView(lib);
const roll = new PianoRoll();
const channels = new Channels();
const voices = new VoiceScopes();
const inst = new Instruments();
const board = new Banks();
const rack = new Rack();
const patterns = new Patterns();
const spec = new Spectrogram();
const opts: Options = {reverbType: 3, reverbDepth: 0x3000, reverbMode: "tone", master: 1};
let song: SongEntry | null = null;
/** The reverb for songs without a game default: the last one picked while such a song played. */
let userReverb = {reverbType: 3, reverbDepth: 0x3000};
let snap: Snapshot | null = null;
let snapAt = 0;
let wasEnded = false;
type Tab = "viz" | "rack" | "inst" | "banks" | "spec" | "subs" | "sun";
let tab: Tab = "viz";

const status = h("span", {class: "status"});
const formatLabel = (f: ExportFormat) =>
  f.rate / 1000 + " kHz " + (f.bits === 32 ? "32-bit float" : f.bits + "-bit");
const setStatus = (s: string) => {
  status.textContent = s;
};

async function loadSong(s: SongEntry, autoplay: boolean, at = 0): Promise<void> {
  deck.unload();
  if (s !== song) {
    const r = s.seq.reverb
      ? {reverbType: s.seq.reverb.type, reverbDepth: s.seq.reverb.depth}
      : userReverb;
    Object.assign(opts, r);
    player.send({t: "opts", ...r});
    transport.showReverb(r.reverbType, r.reverbDepth);
  }
  song = s;
  const entry = lib.bank(s.bankId) ?? null;
  const bank = entry?.bank ?? null;
  const follow = inst.following && libView.selected?.kind !== "vag";
  inst.setSong(entry, s.timeline.notes, s.seq.instruments);
  if (follow && tab === "inst") inst.showSong();
  player.send({t: "load", seq: s.seq, bank});
  if (at > 0) player.send({t: "seek", sec: at});
  if (autoplay) player.send({t: "play"});
  roll.setTimeline(s.timeline, songKey(s));
  transport.setSong(s, entry);
  patterns.setSong(s, lib.songs);
  board.setSong(s, lib.banks, lib.songs);
  const plan = rackPlan(s.seq, bank);
  rack.setSong({plan, gaps: driverGaps(s.family, s.seq), tickHz: s.seq.driverHz ?? 60});
  channels.used = s.timeline.channels;
  libView.selected = {kind: "song", id: s.id};
  libView.playing = s.id;
  libView.render();
  wasEnded = false;
  if (!bank)
    setStatus(
      s.family === "fft"
        ? "No FFT sample set (WAVESET.WD or the .psflib) is loaded — drop it too"
        : "No sound bank matched this song — pick one on the Banks tab",
    );
  await player.ensure();
}

/** Names a song across sessions, for settings kept per song. */
const songKey = (s: SongEntry): string => [s.origin, s.offset, s.part?.name ?? ""].join("|");

let stepAt = -1;
function step(dir: number): void {
  const tr = deck.track;
  if (tr)
    return void deck.load(
      lib.tracks[(lib.tracks.indexOf(tr) + dir + lib.tracks.length) % lib.tracks.length],
      true,
    );
  // Prev and next follow the sidebar, so they skip what it hides; effects step through effects.
  const list = libView.visibleSongs(!!song && isEffect(song));
  if (list.length === 0) return;
  // An effect shared by stages is listed once per stage: carry on from the row last stepped to.
  const i = song ? (list[stepAt] === song ? stepAt : list.indexOf(song)) : -1;
  stepAt = (i + dir + list.length) % list.length;
  const next = list[stepAt];
  void loadSong(next, true);
}

const transport = new Transport({
  play: async () => {
    if (deck.track) return deck.audio.toggle();
    await player.ensure();
    if (!song) {
      if (lib.songs[0]) void loadSong(lib.songs[0], true);
      return;
    }
    player.send({t: snap?.playing ? "pause" : "play"});
  },
  stop: () => (deck.track ? deck.audio.stop() : player.send({t: "stop"})),
  prev: () => step(-1),
  next: () => step(1),
  seek: (sec) => seekTo(sec),
  banks: () => setTab("banks"),
  opts: (o) => {
    if (o.master !== undefined) deck.audio.volume = o.master;
    Object.assign(opts, o);
    if (!song?.seq.reverb)
      userReverb = {reverbType: opts.reverbType ?? 3, reverbDepth: opts.reverbDepth ?? 0x3000};
    player.send({t: "opts", ...o});
  },
  retime: (loops, fadeSec) => {
    lib.retime(loops, fadeSec);
    player.send({t: "opts", loops, fadeSec});
    if (song) {
      roll.setTimeline(song.timeline, songKey(song));
      transport.setSong(song, lib.bank(song.bankId) ?? null);
    }
    libView.render();
  },
  exportWav: async () => {
    if (deck.track)
      return download(await deck.wav(deck.track), fileSafe(deck.track.label) + ".wav");
    const b = song && lib.bank(song.bankId);
    if (!song || !b) return setStatus("Select a song with a sound bank first");
    const name = fileSafe(song.label);
    const {L, R} = await renderSong(
      song.seq,
      b.bank,
      {...opts, loops: lib.loops, fadeSec: lib.fadeSec, mute: channels.mask},
      song.timeline.duration + 10,
      (s) => setStatus("Rendering " + name + " — " + fmtTime(s)),
    );
    const f = transport.exportFormat;
    download(new Blob([encodeRender(L, R, f) as BlobPart], {type: "audio/wav"}), name + ".wav");
    setStatus("Rendered " + name + " (" + fmtTime(L.length / 44100) + ", " + formatLabel(f) + ")");
  },
  exportStems: async () => {
    const s = song;
    const b = s && lib.bank(s.bankId);
    if (!s || !b) return setStatus("Select a song with a sound bank first");
    const name = fileSafe(s.label);
    const used = [...Array(32).keys()].filter((c) => (s.timeline.channels >>> c) & 1);
    const zip = new ZipWriter();
    const firstProg = new Map<number, number | undefined>();
    for (const n of s.timeline.notes) if (!firstProg.has(n.ch)) firstProg.set(n.ch, n.prog);
    for (const [i, c] of used.entries()) {
      const prog = firstProg.get(c);
      const label = "Channel " + (c + 1) + (prog === undefined ? "" : " (program " + prog + ")");
      // optilint-disable-next-line await-in-loop -- one stem at a time bounds memory and keeps progress in order
      const {L, R} = await renderSong(
        s.seq,
        b.bank,
        {...opts, loops: lib.loops, fadeSec: lib.fadeSec, mute: ~(1 << c) >>> 0},
        s.timeline.duration + 10,
        (sec) =>
          setStatus(
            `Rendering stems of ${name} — ${i + 1}/${used.length}, ${label}, ${fmtTime(sec)}`,
          ),
      );
      zip.add(
        String(c + 1).padStart(2, "0") + " " + label + ".wav",
        encodeRender(L, R, transport.exportFormat, transport.exportFormat.monoStems),
      );
    }
    download(zip.blob(), name + " (stems).zip");
    setStatus("Saved " + used.length + " stems of " + name);
  },
  exportMidi: () => {
    if (!song) return;
    const mid = seqToMidi(song.seq, {
      title: song.title || song.label,
      loops: lib.loops,
      fadeSec: lib.fadeSec,
      bank: lib.bank(song.bankId)?.bank,
    });
    download(new Blob([mid as BlobPart], {type: "audio/midi"}), fileSafe(song.label) + ".mid");
  },
  exportAlbum: () => void album.run(),
  exportNotes: () => {
    if (!song) return setStatus("Select a song first");
    const title = song.title || song.label;
    // The roll's grid, so a downbeat or meter picked there carries over.
    const m = roll.bars?.perBar ? roll.bars : meterOf(song.seq);
    const text = transcript(song.seq, gridOf(title, m));
    download(new Blob([text], {type: "text/plain"}), fileSafe(song.label) + " (notes).txt");
  },
  exportSf2: () => {
    const b = song && lib.bank(song.bankId);
    if (!song || !b) return setStatus("Select a song with a sound bank first");
    const sf2 = bankToSf2(b.bank, {name: b.label, linear: !!song.seq.linear});
    download(new Blob([sf2 as BlobPart], {type: "audio/x-soundfont"}), fileSafe(b.label) + ".sf2");
    setStatus(
      "Saved " + b.label + ".sf2 — load it in your MIDI player or DAW with the song’s .mid",
    );
  },
});

transport.el.append(patterns.el);

const album = new AlbumExport({
  lib,
  view: libView,
  format: () => transport.exportFormat,
  opts: () => opts,
  userReverb: () => userReverb,
  setStatus,
  formatLabel,
});

const seekTo = (sec: number) => (deck.track ? deck.audio.seek(sec) : player.send({t: "seek", sec}));

player.onSnapshot = (s) => {
  snap = s;
  snapAt = performance.now();
  if (s.ended && !wasEnded) {
    wasEnded = true;
    if (transport.autoNext.checked) step(1);
  } else if (!s.ended) wasEnded = false;
};

channels.onMute = (mask) => {
  roll.mute = voices.mute = mask;
  player.send({t: "opts", mute: mask});
};
roll.onSeek = (sec) => player.send({t: "seek", sec});
/** Swaps the playing song's bank and goes on from the same place. */
function pickBank(id: number, manual: boolean): void {
  if (!song) return;
  song.bankId = id;
  song.manual = manual;
  void loadSong(song, !!snap?.playing, snap?.time ?? 0);
}
board.onPick = (id) => pickBank(id, true);
patterns.onPick = (s, keep) => void loadSong(s, true, keep ? (snap?.time ?? 0) : 0);
board.onAuto = () => song && pickBank(song.autoId, false);
inst.onBank = (b) => player.send({t: "audition", bank: b?.bank ?? null});
inst.usageFor = (b) => {
  const songs = lib.songs.filter((s) => s.bankId === b.id);
  return songs.length > 0
    ? playedKeys(songs.map((s) => ({notes: s.timeline.notes, instruments: s.seq.instruments})))
    : (b.keys ?? new Map());
};
inst.onNote = (prog, note, on, vel) => {
  void player.ensure();
  player.send({t: "note", on, prog, note, vel});
};
inst.sample.onPlay = (data, rate) => {
  void player.ensure();
  player.send({t: "vag", data: data.slice(), rate});
};
inst.sample.onStop = () => player.send({t: "vag", data: null, rate: 0});
inst.sample.onExport = (pcm, rate, title) =>
  download(encodeWav(pcmToFloat(pcm), null, rate), title + ".wav");

// Layout
const scans = new ScanClient();
const showRoll = (on: boolean) => {
  roll.el.hidden = channels.el.hidden = voices.el.hidden = !on;
};
const deck = new CdDeck(scans, {
  takeOver(t) {
    player.send({t: "stop"});
    song = null;
    inst.setSong(null);
    board.setSong(null, lib.banks, lib.songs);
    rack.setSong(null);
    showRoll(false);
    transport.setTrack(t);
    patterns.setSong(null, lib.songs);
    libView.selected = {kind: "track", id: t.id};
    libView.playing = t.id;
    libView.render();
  },
  release: () => showRoll(true),
  status: setStatus,
});
deck.audio.onEnded = () => transport.autoNext.checked && step(1);
player.media = deck.audio.element;
deck.wave.el.hidden = true;
const vizEl = h("section", {class: "viz"}, roll.el, deck.wave.el, channels.el, voices.el);
const tabs = h("nav", {class: "tabs"});
const welcome = h(
  "div",
  {class: "welcome"},
  h("h2", {}, "Drop a PlayStation disc image or music files"),
  h(
    "p",
    {},
    "Raw .bin/.img (2352-byte sectors), .iso, .chd or .ecm images, .spum packs, PSF/MiniPSF rips, or loose .seq/.sep/.vab/.vh+.vb/.vag files. Folders work too.",
  ),
  h("p", {class: "dim"}, "Everything runs locally in your browser — nothing is uploaded."),
);
const specEl = h("section", {class: "spec-view"}, spec.el);
const subs = new Subtitles((sec) => seekTo(sec));
const sun = new Sunburst((t) => libView.onPick({kind: "track", id: t.id}));
const setTab = (t: Tab) => {
  tab = t;
  vizEl.hidden = t !== "viz";
  rack.el.hidden = t !== "rack";
  inst.el.hidden = t !== "inst";
  board.el.hidden = t !== "banks";
  specEl.hidden = t !== "spec";
  subs.el.hidden = t !== "subs";
  sun.el.hidden = t !== "sun";
  if (t === "spec") void player.ensure();
  for (const b of tabs.children) b.classList.toggle("sel", (b as HTMLElement).dataset.tab === t);
  if (t === "inst") inst.sample.draw();
  if (t === "banks") board.show();
};
for (const [id, label] of [
  ["viz", "Visualizer"],
  ["rack", "Rack"],
  ["inst", "Instruments"],
  ["banks", "Banks"],
  ["spec", "Spectrogram"],
  ["subs", "Subtitles"],
  ["sun", "Sections"],
] as const) {
  const onclick = () => {
    // A bank or sample picked in the sidebar stays; a click on the open tab returns to the song.
    const picked = libView.selected?.kind === "bank" || libView.selected?.kind === "vag";
    if (id === "inst" && (tab === "inst" || !picked)) inst.showSong();
    setTab(id);
  };
  const b = h("button", {class: "tab", onclick}, label);
  b.dataset.tab = id;
  tabs.append(b);
}
const fileIn = h("input", {type: "file", multiple: true, hidden: true});
const dirIn = h("input", {type: "file", multiple: true, hidden: true, webkitdirectory: true});
const scanJobs = new ScanJobs();
let scansOpen = 0;
const header = h(
  "header",
  {},
  h("h1", {}, "PSX", h("span", {}, "Music")),
  h("button", {class: "btn", onclick: () => fileIn.click()}, "Open files…"),
  h("button", {class: "btn", onclick: () => dirIn.click()}, "Open folder…"),
  fileIn,
  dirIn,
  status,
  scanJobs.el,
  album.zipBtn,
  album.jobs.el,
);
const main = h(
  "main",
  {},
  transport.el,
  tabs,
  welcome,
  vizEl,
  rack.el,
  inst.el,
  board.el,
  specEl,
  subs.el,
  sun.el,
);
const drop = h("div", {class: "drop"}, "Drop to scan");
document.querySelector("#app")?.append(header, libView.el, main, drop);
void loadSerials().then((ok) => ok && libView.render());
setTab("viz");
libView.render();

// Scanning
function fileScanned(m: FileFound): void {
  lib.add(m.file, m.kind, m, m.error, m.tags);
  welcome.hidden = lib.songs.length + lib.banks.length + lib.vags.length + lib.tracks.length > 0;
  libView.render();
  board.setSong(song, lib.banks, lib.songs);
  if (song) patterns.setSong(song, lib.songs);
  if (!song && !deck.track && lib.songs.length > 0) void loadSong(lib.songs[0], false);
}
function scanSummary(): string {
  const n = lib.songs.length;
  const cd = lib.tracks.filter(isCd).length;
  const xa = lib.tracks.filter((t) => t.xa).length;
  const exst = lib.tracks.filter((t) => t.exst).length;
  const vox = lib.tracks.length - cd - xa - exst;
  const cdNote =
    (cd ? ", " + cd + " CD tracks" : "")
    + (xa ? ", " + xa + " XA streams" : "")
    + (vox ? ", " + vox + " voice clips" : "")
    + (exst ? ", " + exst + " streams" : "");
  return n || lib.banks.length > 0 || cdNote
    ? n + " songs, " + lib.banks.length + " banks, " + lib.vags.length + " samples" + cdNote
    : "No SEQ/VAB data found";
}
function scanEvent(e: ScanEvent): void {
  if (e.t === "file") fileScanned(e);
  else setStatus("Scanning " + e.file + " — " + Math.round(e.frac * 100) + "%");
}
function scanEnded(): void {
  const stopped = scanJobs.finish();
  setStatus(scanSummary() + (stopped ? " — " + stopped : ""));
}
/**
 * The glyph names table if built (scripts/tools/mgs-glyphs.ts). A worker would resolve its URL
 * against itself.
 */
const glyphTable = fetch("./mgs-glyphs.local.json")
  .then((r) => (r.ok && r.headers.get("content-type")?.includes("json") ? r.json() : undefined))
  .catch(() => {});

async function scan(files: File[]): Promise<void> {
  if (files.length === 0) return;
  scansOpen++;
  scanJobs.start();
  setStatus("Scanning " + files.length + " file(s)…");
  try {
    await scans.scan(files, await glyphTable, scanEvent, (t) => scanJobs.add(t));
  } finally {
    scansOpen--;
    if (scansOpen === 0) scanEnded();
  }
}
fileIn.onchange = () => scan([...(fileIn.files ?? [])]);
dirIn.onchange = () => scan([...(dirIn.files ?? [])]);
window.addEventListener("dragover", (e) => {
  e.preventDefault();
  drop.classList.add("on");
});
window.addEventListener("dragleave", (e) => {
  if (!e.relatedTarget) drop.classList.remove("on");
});
window.addEventListener("drop", async (e) => {
  e.preventDefault();
  drop.classList.remove("on");
  if (e.dataTransfer) scan(await droppedFiles(e.dataTransfer));
});

libView.onPick = (p) => {
  libView.selected = p;
  if (p.kind === "song" || p.kind === "track") {
    const s = lib.song(p.id);
    const t = lib.track(p.id);
    if (s) void loadSong(s, true);
    if (t) void player.ensure().then(() => deck.load(t, true));
    if (t && (tab === "inst" || tab === "banks")) setTab("viz");
    return;
  }
  if (p.kind === "bank") inst.setBank(lib.bank(p.id) ?? null);
  else {
    const v = lib.vag(p.id);
    if (v) {
      inst.showStandalone(v);
      inst.sample.play();
    }
  }
  libView.render();
  setTab("inst");
};

// Keyboard: transport shortcuts, and note keys on the Instruments tab
const held = new Map<string, number>();
/** True for a control that takes the key itself; sliders and checkboxes do not. */
function takesKeys(t: HTMLElement): boolean {
  return (
    t instanceof HTMLSelectElement
    || (t instanceof HTMLInputElement && !(t.type === "range" || t.type === "checkbox"))
  );
}
/** Plays the key as a note on the shown program; false when it is not a note key. */
function auditionKey(e: KeyboardEvent): boolean {
  const n = keyToNote(e.key, 48);
  if (n < 0) return false;
  if (!e.repeat && inst.prog >= 0 && !held.has(e.key.toLowerCase())) {
    held.set(e.key.toLowerCase(), n);
    inst.onNote(inst.prog, n, true, 100);
  }
  return true;
}
function transportKey(key: string): void {
  const time = deck.track ? deck.audio.time : (snap?.time ?? 0);
  if (key === "ArrowRight") seekTo(time + 5);
  else if (key === "ArrowLeft") seekTo(Math.max(0, time - 5));
  else if (key === "n" && tab !== "inst") step(1);
  else if (key === "p" && tab !== "inst") step(-1);
}
window.addEventListener("keydown", (e) => {
  if (takesKeys(e.target as HTMLElement)) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.code === "Space") {
    e.preventDefault();
    if (!e.repeat) (transport.el.querySelector(".big") as HTMLButtonElement).click();
    return;
  }
  if (tab === "inst" && auditionKey(e)) return;
  transportKey(e.key);
});
window.addEventListener("keyup", (e) => {
  const n = held.get(e.key.toLowerCase());
  if (n === undefined) return;
  held.delete(e.key.toLowerCase());
  inst.onNote(inst.prog, n, false, 0);
});

/** The song's time now, moved on from the last snapshot by up to 50 ms. */
function songTime(): number {
  const t = snap?.time ?? 0;
  return snap?.playing ? t + Math.min(0.05, (performance.now() - snapAt) / 1000) : t;
}

function drawTrack(track: NonNullable<typeof deck.track>): void {
  if (tab === "viz") deck.wave.draw(deck.audio.time);
  else if (tab === "spec") spec.draw(player.taps, deck.audio.playing);
  else if (tab === "subs") subs.update(track, deck.audio.time);
  else if (tab === "sun") sun.update(lib.tracks, track, deck.audio.time);
  transport.update(deck.audio.time, track.duration, deck.audio.playing);
}

function drawSong(): void {
  const t = songTime();
  if (tab === "viz") {
    roll.draw(t);
    channels.update(snap);
    voices.draw(snap);
  } else if (tab === "rack") rack.update(snap?.rack);
  else if (tab === "spec") spec.draw(player.taps, !!snap?.playing);
  else if (tab === "subs") subs.update(undefined, t);
  else if (tab === "sun") sun.update(lib.tracks, undefined, 0);
  else if (tab === "inst") inst.update(snap);
  transport.update(t, song?.timeline.duration ?? 0, !!snap?.playing);
}

function frame(): void {
  if (deck.track) drawTrack(deck.track);
  else drawSong();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
