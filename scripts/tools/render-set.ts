// Picks songs that use every feature of their driver, and hashes how each one sounds.
import {SeqCursor} from "@psx/formats/cursor";
import {
  ADSR,
  CC,
  LFO,
  LFO_ON,
  NOTE_OFF,
  NOTE_ON,
  REFRESH,
  type SeqEvent,
  TEMPO,
  TONE_EDIT,
} from "@psx/formats/seq";
import {hunkPool} from "@psx/scan/chd-pool";
import {useHunkPool} from "@psx/scan/chd";
import {scanFile} from "@psx/scan/files";
import {RATE} from "@psx/spu/spu";
import {Library, type SongEntry} from "../../src/library/library";
import {Engine} from "../../src/player/engine";
import {HANDLED_CC} from "../../src/player/sequencer";
import {songBank} from "../../src/player/song-bank";
import type {Bank} from "../../src/player/types";
import {fixedStore, loadSlice, plain, sliceFile} from "./disc-slice";

/** Seconds rendered from the start, after a seek, and then with one channel muted. */
const [START, SEEK, MUTE] = [20, 6, 3];
const BLOCK = 2048;
/** How many songs of a family should use each feature. */
const COVER = 2;
/** Songs a family gets even when fewer cover its features. */
const LEAST = 4;

export const PARTS = ["start", "seek", "mute", "state"] as const;
export type Hashes = string[];

export interface Playable {
  key: string;
  song: SongEntry;
  bank: Bank;
}
export interface Candidate {
  disc: string;
  key: string;
  family: string;
  features: Set<string>;
}

/** The songs of a recording (.slice) or of a disc image that have a bank, by file and offset. */
export async function playables(path: string): Promise<Playable[]> {
  const slice = path.endsWith(".slice") ? await loadSlice(path) : undefined;
  if (!slice) {
    const worker = new URL("../../src/scan/chd-worker.ts", import.meta.url).href;
    useHunkPool(hunkPool(() => new Worker(worker), 2));
  }
  const file = slice ? sliceFile(slice) : new File([Bun.file(path)], path.replace(/^.*\//, ""));
  const store = slice && fixedStore(slice.manifest);
  const found = await scanFile(file, [file], () => {}, undefined, store);
  const lib = new Library();
  lib.add(file.name, found.kind, found, undefined, found.tags);
  const seen = new Map<string, number>();
  return lib.songs.flatMap((song) => {
    const n = (seen.get(song.name) ?? 0) + 1;
    seen.set(song.name, n);
    const bank = lib.bank(song.bankId)?.bank;
    return bank ? [{key: n > 1 ? `${song.name} #${n}` : song.name, song, bank}] : [];
  });
}

function eventFeature(e: SeqEvent, kcet: boolean): string | undefined {
  if (e.kind === CC)
    return kcet || HANDLED_CC.has(e.a) ? "cc " + e.a + (e.b ? "" : " off") : undefined;
  if (e.kind === LFO) return `lfo ${e.a}` + ((e.a & 7) === LFO_ON ? " wave " + e.b : "");
  if (e.kind === ADSR) return "adsr " + e.a;
  if (e.kind === TONE_EDIT) return "tone " + (e.a >= 512 ? "all " : "") + (e.a & 31);
  return "event " + e.kind;
}

/** Follows held notes, for what depends on them: legato, and changes that reach a sounding note. */
class Held {
  private readonly notes = new Map<number, Set<number>>();
  private readonly mono = new Set<number>();
  /** Channels with a volume or pan that their notes don't have yet (REFRESH). */
  private readonly stale = new Set<number>();

  see(e: SeqEvent, out: Set<string>): void {
    if (e.delta > 0 && this.stale.size > 0) out.add("late refresh");
    const held = this.notes.get(e.ch) ?? new Set();
    this.notes.set(e.ch, held);
    if (e.kind === NOTE_ON) {
      if (held.size > 0) out.add(this.mono.has(e.ch) ? "mono legato" : "chord");
      held.add(e.a);
    } else if (e.kind === NOTE_OFF) held.delete(e.a);
    else if (e.kind === REFRESH) this.stale.delete(e.ch);
    else if (e.kind === CC) this.control(e, held.size > 0, out);
  }

  private control(e: SeqEvent, sounding: boolean, out: Set<string>): void {
    if (e.a === 126 && e.b) this.mono.add(e.ch);
    else if (e.a === 126) this.mono.delete(e.ch);
    if (!sounding || !HANDLED_CC.has(e.a)) return;
    out.add(`cc ${e.a} held`);
    if (e.a === 7 || e.a === 10 || e.a === 11) this.stale.add(e.ch);
  }
}

/** Whether the bank has a tone for some note in the part that is rendered from the start. */
function sounds({seq, timeline}: SongEntry, bank: Bank): boolean {
  const {programs} = seq.instruments ? songBank(bank, seq.instruments) : bank;
  return timeline.notes.some(
    (n) =>
      n.t0 < START - 1
      && programs[n.prog]?.tones.some((t) => n.note >= t.min && n.note <= t.max && t.vol > 0),
  );
}

/** What the song asks of the player in the part that is rendered from the start. */
export function features({song, bank}: Playable): Set<string> {
  const {seq} = song;
  const out = new Set<string>();
  if (sounds(song, bank)) out.add("sounds");
  const flags = ["linear", "mono", "panLevel", "panSides", "latched", "kcet", "driverHz"] as const;
  for (const f of flags) if (seq[f]) out.add(f);
  if (seq.instruments) out.add("instruments");
  const cursor = new SeqCursor(seq);
  const held = new Held();
  let {tempo} = seq;
  let time = 0;
  for (let e = cursor.event, n = 0; e && n < 1e5; cursor.next(), e = cursor.event, n++) {
    time += (e.delta * tempo) / 1e6 / seq.resolution;
    if (time > START - 1) break;
    if (e.kind === TEMPO) tempo = e.a;
    held.see(e, out);
    const f = eventFeature(e, !!seq.kcet);
    if (f) out.add(f);
  }
  if (!seq.latched) out.delete("late refresh");
  return out;
}

/** A few songs, found greedily, that cover each family's features COVER times. */
export function choose(all: Candidate[]): Candidate[] {
  const picked: Candidate[] = [];
  for (const family of new Set(all.map((c) => c.family))) {
    const left = new Set(all.filter((c) => c.family === family && c.features.has("sounds")));
    const need = new Map<string, number>();
    for (const c of left) for (const f of c.features) need.set(f, COVER);
    const gain = (c: Candidate) => [...c.features].filter((f) => need.get(f)! > 0).length;
    for (let n = 0; left.size > 0; n++) {
      const best = [...left].reduce((a, b) => (gain(b) > gain(a) ? b : a));
      if (gain(best) === 0 && n >= LEAST) break;
      picked.push(best);
      left.delete(best);
      for (const f of best.features) need.set(f, need.get(f)! - 1);
    }
  }
  return picked;
}

/** Plays a song as the app does, then seeks and mutes; a hash of each part and of the display state. */
export function hashSong({song, bank}: Playable): {hashes: Hashes; peak: number} {
  const engine = new Engine();
  const {reverb} = song.seq;
  engine.handle({t: "opts", reverbType: reverb?.type ?? 3, reverbDepth: reverb?.depth ?? 0x3000});
  engine.handle({t: "load", seq: song.seq, bank});
  engine.handle({t: "play"});
  const state = new Bun.CryptoHasher("md5");
  let peak = 0;
  const play = (seconds: number): string => {
    const sound = new Bun.CryptoHasher("md5");
    const [l, r] = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
    for (let n = 0, k = 0; n < seconds * RATE; n += BLOCK, k++) {
      l.fill(0);
      r.fill(0);
      engine.render(l, r, 0, BLOCK);
      sound.update(l).update(r);
      for (const x of l) peak = Math.max(peak, Math.abs(x));
      if (k % 8 === 0) state.update(JSON.stringify(engine.snapshot(), plain));
    }
    return sound.digest("hex").slice(0, 12);
  };
  const start = play(START);
  engine.handle({t: "seek", sec: song.timeline.duration * 0.6});
  engine.handle({t: "play"});
  const seek = play(SEEK);
  const busy = song.timeline.notes.find((n) => n.t0 >= song.timeline.duration * 0.6)?.ch ?? 0;
  engine.handle({t: "opts", mute: 1 << busy});
  const mute = play(MUTE);
  return {hashes: [start, seek, mute, state.digest("hex").slice(0, 12)], peak};
}
