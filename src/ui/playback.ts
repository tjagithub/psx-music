import type {Player} from "../audio/player";
import {driverGaps} from "../library/drivers";
import type {Library, SongEntry, TrackEntry} from "../library/library";
import {isEffect} from "../library/library-tree";
import {rackPlan} from "../player/rack-plan";
import type {Options, Snapshot} from "../player/types";
import type {ScanClient} from "../scan/client";
import type {Banks} from "./banks";
import {CdDeck} from "./cd-deck";
import type {Channels} from "./channels";
import type {Instruments} from "./instruments";
import type {LibraryView} from "./library-view";
import type {Patterns} from "./patterns";
import type {PianoRoll} from "./pianoroll";
import type {Rack} from "./rack";
import type {Session} from "./session";
import type {Transport} from "./transport";
import type {VoiceScopes} from "./voices";

interface Parts {
  player: Player;
  lib: Library;
  session: Session;
  scans: ScanClient;
  libView: LibraryView;
  roll: PianoRoll;
  channels: Channels;
  voices: VoiceScopes;
  inst: Instruments;
  board: Banks;
  rack: Rack;
  patterns: Patterns;
  /** Read late, because the transport's buttons call back into this. */
  transport: () => Transport;
  instOpen: () => boolean;
  setStatus: (s: string) => void;
}

/** Names a song across sessions, for settings kept per song. */
const songKey = (s: SongEntry): string => [s.origin, s.offset, s.part?.name ?? ""].join("|");

/** Loads songs and streams, moves between them, and tells the views what is on. */
export class Playback {
  readonly deck: CdDeck;
  private wasEnded = false;
  private stepAt = -1;

  constructor(private readonly p: Parts) {
    const {player} = p;
    this.deck = new CdDeck(p.scans, {
      takeOver: (t) => this.takeOver(t),
      release: () => this.showRoll(true),
      status: p.setStatus,
    });
    this.deck.audio.onEnded = () => p.transport().autoNext.checked && this.step(1);
    this.deck.wave.el.hidden = true;
    player.media = this.deck.audio.element;
    player.onSnapshot = (s) => this.onSnapshot(s);
  }

  async load(s: SongEntry, autoplay: boolean, at = 0): Promise<void> {
    const {player, lib, session, libView, roll, inst} = this.p;
    this.deck.unload();
    if (s !== session.song) {
      const r = s.seq.reverb
        ? {reverbType: s.seq.reverb.type, reverbDepth: s.seq.reverb.depth}
        : session.userReverb;
      Object.assign(session.opts, r);
      player.send({t: "opts", ...r});
      this.p.transport().showReverb(r.reverbType, r.reverbDepth);
    }
    session.song = s;
    const entry = lib.bank(s.bankId) ?? null;
    const bank = entry?.bank ?? null;
    const follow = inst.following && libView.selected?.kind !== "vag";
    inst.setSong(entry, s.timeline.notes, s.seq.instruments);
    if (follow && this.p.instOpen()) inst.showSong();
    player.send({t: "load", seq: s.seq, bank});
    if (at > 0) player.send({t: "seek", sec: at});
    if (autoplay) player.send({t: "play"});
    roll.setTimeline(s.timeline, songKey(s));
    this.p.transport().setSong(s, entry);
    this.p.patterns.setSong(s, lib.songs);
    this.p.board.setSong(s, lib.banks, lib.songs);
    const plan = rackPlan(s.seq, bank);
    this.p.rack.setSong({plan, gaps: driverGaps(s.family, s.seq), tickHz: s.seq.driverHz ?? 60});
    this.p.channels.used = s.timeline.channels;
    libView.selected = {kind: "song", id: s.id};
    libView.playing = s.id;
    libView.render();
    this.wasEnded = false;
    if (!bank)
      this.p.setStatus(
        s.family === "fft"
          ? "No FFT sample set (WAVESET.WD or the .psflib) is loaded — drop it too"
          : "No sound bank matched this song — pick one on the Banks tab",
      );
    await player.ensure();
  }

  async toggle(): Promise<void> {
    const {player, lib, session} = this.p;
    if (this.deck.track) return this.deck.audio.toggle();
    await player.ensure();
    if (!session.song) {
      if (lib.songs[0]) void this.load(lib.songs[0], true);
      return;
    }
    player.send({t: session.snap?.playing ? "pause" : "play"});
  }

  stop(): void {
    if (this.deck.track) this.deck.audio.stop();
    else this.p.player.send({t: "stop"});
  }

  seek(sec: number): void {
    if (this.deck.track) this.deck.audio.seek(sec);
    else this.p.player.send({t: "seek", sec});
  }

  step(dir: number): void {
    const {lib, libView} = this.p;
    const {song} = this.p.session;
    const tr = this.deck.track;
    if (tr)
      return void this.deck.load(
        lib.tracks[(lib.tracks.indexOf(tr) + dir + lib.tracks.length) % lib.tracks.length],
        true,
      );
    // Prev and next follow the sidebar, so they skip what it hides; effects step through effects.
    const list = libView.visibleSongs(!!song && isEffect(song));
    if (list.length === 0) return;
    // An effect shared by stages is listed once per stage: carry on from the row last stepped to.
    const i = song ? (list[this.stepAt] === song ? this.stepAt : list.indexOf(song)) : -1;
    this.stepAt = (i + dir + list.length) % list.length;
    void this.load(list[this.stepAt], true);
  }

  /** Swaps the playing song's bank and goes on from the same place. */
  pickBank(id: number, manual: boolean): void {
    const {song, snap} = this.p.session;
    if (!song) return;
    song.bankId = id;
    song.manual = manual;
    void this.load(song, !!snap?.playing, snap?.time ?? 0);
  }

  setOptions(o: Options): void {
    const {session, player} = this.p;
    const {opts} = session;
    if (o.master !== undefined) this.deck.audio.volume = o.master;
    Object.assign(opts, o);
    if (!session.song?.seq.reverb)
      session.userReverb = {
        reverbType: opts.reverbType ?? 3,
        reverbDepth: opts.reverbDepth ?? 0x3000,
      };
    player.send({t: "opts", ...o});
  }

  retime(loops: number, fadeSec: number): void {
    const {lib, player, roll, libView} = this.p;
    const {song} = this.p.session;
    lib.retime(loops, fadeSec);
    player.send({t: "opts", loops, fadeSec});
    if (song) {
      roll.setTimeline(song.timeline, songKey(song));
      this.p.transport().setSong(song, lib.bank(song.bankId) ?? null);
    }
    libView.render();
  }

  private onSnapshot(s: Snapshot): void {
    this.p.session.setSnapshot(s);
    if (s.ended && !this.wasEnded) {
      this.wasEnded = true;
      if (this.p.transport().autoNext.checked) this.step(1);
    } else if (!s.ended) this.wasEnded = false;
  }

  /** A stream starts: the song and its views make way. */
  private takeOver(t: TrackEntry): void {
    const {player, lib, session, libView, inst, board, rack, patterns} = this.p;
    player.send({t: "stop"});
    session.song = null;
    inst.setSong(null);
    board.setSong(null, lib.banks, lib.songs);
    rack.setSong(null);
    this.showRoll(false);
    this.p.transport().setTrack(t);
    patterns.setSong(null, lib.songs);
    libView.selected = {kind: "track", id: t.id};
    libView.playing = t.id;
    libView.render();
  }

  private showRoll(on: boolean): void {
    const {roll, channels, voices} = this.p;
    roll.el.hidden = channels.el.hidden = voices.el.hidden = !on;
  }
}
