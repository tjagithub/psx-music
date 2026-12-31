import {effect} from "@preact/signals-core";
import "./style.css";
import "./rack.css";
import {Player} from "./audio/player";
import {encodeWav, pcmToFloat} from "./export/wav";
import {Library} from "./library/library";
import {loadSerials} from "./library/serials";
import {hasLines} from "./library/tracks";
import {playedKeys} from "./player/song-bank";
import {ScanClient} from "./scan/client";
import type {FileFound} from "./scan/plan";
import {AlbumExport} from "./ui/album-export";
import {Banks} from "./ui/banks";
import {Channels} from "./ui/channels";
import {download, h} from "./ui/dom";
import {exportActions, formatLabel} from "./ui/exports";
import {Install, keepOffline} from "./ui/install";
import {Instruments} from "./ui/instruments";
import {LibraryView} from "./ui/library-view";
import {Patterns} from "./ui/patterns";
import {PianoRoll} from "./ui/pianoroll";
import {Playback} from "./ui/playback";
import {Rack} from "./ui/rack";
import {ScanView} from "./ui/scan-view";
import {Session} from "./ui/session";
import {listenForKeys} from "./ui/shortcuts";
import {Spectrogram} from "./ui/spectrogram";
import {Subtitles} from "./ui/subtitles";
import {Sunburst} from "./ui/sunburst";
import {Tabs} from "./ui/tabs";
import {Transport} from "./ui/transport";
import {VoiceScopes} from "./ui/voices";

const player = new Player();
const lib = new Library();
const session = new Session();
const libView = new LibraryView(lib, session);
const roll = new PianoRoll(session);
const channels = new Channels(session);
const voices = new VoiceScopes();
const inst = new Instruments(session);
const board = new Banks(session, lib);
const rack = new Rack(session);
const patterns = new Patterns(session, lib);
const spec = new Spectrogram();

const status = h("span", {class: "status"});
const setStatus = (s: string) => {
  status.textContent = s;
};

const scans = new ScanClient();
const playback = new Playback({
  player,
  lib,
  session,
  scans,
  libView,
  inst,
  autoNext: () => transport.autoNext.checked,
  setStatus,
});
const {deck} = playback;

const transport = new Transport(
  {
    play: () => playback.toggle(),
    stop: () => playback.stop(),
    prev: () => playback.step(-1),
    next: () => playback.step(1),
    seek: (sec) => playback.seek(sec),
    banks: () => tabs.show("banks"),
    opts: (o) => playback.setOptions(o),
    retime: (loops, fadeSec) => playback.retime(loops, fadeSec),
    exportAlbum: () => void album.run(),
    ...exportActions({
      lib,
      deck,
      session,
      format: () => transport.exportFormat,
      mute: () => channels.mask,
      bars: () => roll.bars,
      setStatus,
    }),
  },
  session,
);
transport.el.append(patterns.el);

const album = new AlbumExport({
  lib,
  view: libView,
  format: () => transport.exportFormat,
  opts: () => session.opts.value,
  userReverb: () => session.userReverb,
  setStatus,
  formatLabel,
});

channels.onMute = (mask) => {
  roll.mute = voices.mute = mask;
  player.send({t: "opts", mute: mask});
};
roll.onSeek = (sec) => player.send({t: "seek", sec});
board.onPick = (id) => playback.pickBank(id, true);
board.onAuto = () => session.song && playback.pickBank(session.song.autoId, false);
patterns.onPick = (s, keep) => void playback.load(s, true, keep ? (session.snap?.time ?? 0) : 0);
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

async function playDemo(): Promise<void> {
  void player.ensure(); // while the click still counts as permission to play
  const r = await fetch("./demo.bin").catch(() => {});
  if (!r?.ok) return setStatus("Could not load the demo");
  await scanView.scan([new File([await r.blob()], "demo.bin")]);
  if (session.song) void playback.load(session.song, true);
}

// Layout
const install = new Install();
const welcome = h(
  "div",
  {class: "welcome"},
  h("p", {}, "Play the music inside your PlayStation discs, and watch how it works."),
  h("h2", {}, "Drop a PlayStation disc image or music files"),
  h(
    "div",
    {class: "start"},
    h("button", {class: "btn", onclick: () => void playDemo()}, "Try the demo"),
    ...install.els,
  ),
  h(
    "p",
    {},
    "Raw .bin/.img (2352-byte sectors), .iso, .chd or .ecm images, .spum packs, PSF/MiniPSF rips, or loose .seq/.sep/.vab/.vh+.vb/.vag files. Folders work too.",
  ),
  h("p", {class: "dim"}, "Everything runs locally in your browser — nothing is uploaded."),
);
const subs = new Subtitles((sec) => playback.seek(sec));
const sun = new Sunburst((t) => libView.onPick({kind: "track", id: t.id}));
// a stream shows its waveform where a song shows its notes
effect(() => {
  const stream = !!session.track;
  deck.wave.el.hidden = !stream;
  roll.el.hidden = channels.el.hidden = voices.el.hidden = stream;
});
const tabs = new Tabs(session, [
  {
    id: "viz",
    label: "Visualizer",
    el: h("section", {class: "viz"}, roll.el, deck.wave.el, channels.el, voices.el),
    drawSong(time) {
      roll.draw(time);
      channels.update(session.snap);
      voices.draw(session.snap);
    },
    drawTrack: (_, time) => deck.wave.draw(time),
  },
  {
    id: "rack",
    label: "Rack",
    el: rack.el,
    hasData: () => !session.track,
    drawSong: () => rack.update(session.snap?.rack),
  },
  {
    id: "inst",
    label: "Instruments",
    el: inst.el,
    onClick(open) {
      // A bank or sample picked in the sidebar stays; a click on the open tab returns to the song.
      const kind = session.selected.value?.kind;
      const picked = kind === "bank" || kind === "vag";
      if (open || !picked) inst.showSong();
    },
    onShow: () => inst.sample.draw(),
    drawSong: () => inst.update(session.snap),
  },
  {id: "banks", label: "Banks", el: board.el, onShow: () => board.show()},
  {
    id: "spec",
    label: "Spectrogram",
    el: h("section", {class: "spec-view"}, spec.el),
    onShow: () => void player.ensure(),
    drawSong: () => spec.draw(player.taps, !!session.snap?.playing),
    drawTrack: () => spec.draw(player.taps, deck.audio.playing),
  },
  {
    id: "subs",
    label: "Subtitles",
    el: subs.el,
    hasData: () => hasLines(session.track),
    drawSong: (time) => subs.update(undefined, time),
    drawTrack: (track, time) => subs.update(track, time),
  },
  {
    id: "sun",
    label: "Sections",
    el: sun.el,
    hasData: () => !!session.track?.span,
    drawSong: () => sun.update(lib.tracks, undefined, 0),
    drawTrack: (track, time) => sun.update(lib.tracks, track, time),
  },
]);

function fileScanned(m: FileFound): void {
  lib.add(m.file, m.kind, m, m.error, m.tags);
  welcome.hidden = lib.songs.length + lib.banks.length + lib.vags.length + lib.tracks.length > 0;
  session.added.value++;
  if (!session.current.value && lib.songs.length > 0) void playback.load(lib.songs[0], false);
}
const scanView = new ScanView({lib, scans, onFile: fileScanned, setStatus});

const header = h(
  "header",
  {},
  h("h1", {}, "PSX", h("span", {}, "Music")),
  ...scanView.buttons,
  status,
  scanView.jobs.el,
  album.zipBtn,
  album.jobs.el,
);
const main = h("main", {}, transport.el, tabs.el, welcome, ...tabs.views.map((v) => v.el));
document.querySelector("#app")?.append(header, libView.el, main, scanView.drop);
keepOffline();
void loadSerials().then((ok) => ok && libView.render());

libView.onPick = (p) => {
  session.selected.value = p;
  if (p.kind === "song" || p.kind === "track") {
    const s = lib.song(p.id);
    const t = lib.track(p.id);
    if (s) void playback.load(s, true);
    if (t) void player.ensure().then(() => deck.load(t, true));
    if (t && ["inst", "banks", "rack"].includes(session.tab.value)) tabs.show("viz");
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
  tabs.show("inst");
};

listenForKeys({
  inst,
  noteKeys: () => session.tab.value === "inst",
  playPause: () => transport.el.querySelector<HTMLButtonElement>(".big")?.click(),
  time: () => (session.track ? deck.audio.time : (session.snap?.time ?? 0)),
  seek: (sec) => playback.seek(sec),
  step: (dir) => playback.step(dir),
});

function frame(): void {
  const {track} = session;
  const {audio} = deck;
  if (track) {
    tabs.drawTrack(track, audio.time);
    transport.update(audio.time, track.duration, audio.playing);
  } else {
    const time = session.time();
    tabs.drawSong(time);
    transport.update(time, session.song?.timeline.duration ?? 0, !!session.snap?.playing);
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
