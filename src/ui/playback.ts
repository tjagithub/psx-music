import type {Player} from "../audio/player";
import type {Library, SongEntry} from "../library/library";
import {isEffect} from "../library/library-tree";
import type {Options, Snapshot} from "../player/types";
import type {ScanClient} from "../scan/client";
import {CdDeck} from "./cd-deck";
import type {Instruments} from "./instruments";
import type {LibraryView} from "./library-view";
import type {Session} from "./session";

interface Parts {
  player: Player;
  lib: Library;
  session: Session;
  scans: ScanClient;
  libView: LibraryView;
  inst: Instruments;
  autoNext: () => boolean;
  setStatus: (s: string) => void;
}

/** Loads songs and streams and moves between them; the views follow the session. */
export class Playback {
  readonly deck: CdDeck;
  private wasEnded = false;
  private stepAt = -1;

  constructor(private readonly p: Parts) {
    const {player} = p;
    this.deck = new CdDeck(p.scans, {
      takeOver: (track) => {
        player.send({t: "stop"});
        p.session.show({track});
      },
      status: p.setStatus,
    });
    this.deck.audio.onEnded = () => p.autoNext() && this.step(1);
    player.media = this.deck.audio.element;
    player.onSnapshot = (s) => this.onSnapshot(s);
  }

  async load(s: SongEntry, autoplay: boolean, at = 0): Promise<void> {
    const {player, lib, session, inst} = this.p;
    if (session.track) this.deck.unload();
    if (s !== session.song) {
      const r = s.seq.reverb
        ? {reverbType: s.seq.reverb.type, reverbDepth: s.seq.reverb.depth}
        : session.userReverb;
      session.setOptions(r);
      player.send({t: "opts", ...r});
    }
    const entry = lib.bank(s.bankId) ?? null;
    const bank = entry?.bank ?? null;
    const follow = inst.following && session.selected.value?.kind !== "vag";
    session.show({song: s, bank: entry});
    if (follow && session.tab.value === "inst") inst.showSong();
    player.send({t: "load", seq: s.seq, bank});
    if (at > 0) player.send({t: "seek", sec: at});
    if (autoplay) player.send({t: "play"});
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
    if (session.track) return this.deck.audio.toggle();
    await player.ensure();
    if (!session.song) {
      if (lib.songs[0]) void this.load(lib.songs[0], true);
      return;
    }
    player.send({t: session.snap?.playing ? "pause" : "play"});
  }

  stop(): void {
    if (this.p.session.track) this.deck.audio.stop();
    else this.p.player.send({t: "stop"});
  }

  seek(sec: number): void {
    if (this.p.session.track) this.deck.audio.seek(sec);
    else this.p.player.send({t: "seek", sec});
  }

  step(dir: number): void {
    const {lib, libView} = this.p;
    const {song, track: tr} = this.p.session;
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
    if (o.master !== undefined) this.deck.audio.volume = o.master;
    session.setOptions(o);
    const {reverbType = 3, reverbDepth = 0x3000} = session.opts.value;
    if (!session.song?.seq.reverb) session.userReverb = {reverbType, reverbDepth};
    player.send({t: "opts", ...o});
  }

  retime(loops: number, fadeSec: number): void {
    const {lib, player, session} = this.p;
    lib.retime(loops, fadeSec);
    player.send({t: "opts", loops, fadeSec});
    session.retimed.value++;
  }

  private onSnapshot(s: Snapshot): void {
    this.p.session.setSnapshot(s);
    if (s.ended && !this.wasEnded) {
      this.wasEnded = true;
      if (this.p.autoNext()) this.step(1);
    } else if (!s.ended) this.wasEnded = false;
  }
}
