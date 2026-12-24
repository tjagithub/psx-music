import {parseAkaoSeq} from "@psx/formats/akao";
import {type AkaoSet, akaoBank, parseAkaoSet} from "@psx/formats/akao-set";
import {u16, u32} from "@psx/disc/bytes";
import {NOTE_ON, PROGRAM, type Sequence} from "@psx/formats/seq";
import type {FoundSeq, Place, ScanCtx, ScanResult} from "../types";
import type {RoomSong} from "./akao-rooms";
import type {Source} from "../sources";

interface SetHit {
  place: Place;
  origin: string;
  off: number;
  set: AkaoSet;
}
interface SongHit {
  found: FoundSeq;
  id: number;
  size: number;
  stamp: string;
  top: number;
  v1: boolean;
}
interface Pending {
  sets: SetHit[];
  songs: SongHit[];
  /**
   * Version 1 sample sets that every song of the game uses; later ones (first > 0) overlay the
   * first for some songs.
   */
  globals: SetHit[];
}
const pending = new WeakMap<ScanResult, Pending>();
const pend = (out: ScanResult): Pending => {
  const p = pending.get(out) ?? {sets: [], songs: [], globals: []};
  pending.set(out, p);
  return p;
};
const MUSIC_FIRST = 128;

const at = (p: Place, origin: string, offset: number) => ({
  name: p.name,
  origin,
  offset,
  file: p.file,
  inner: p.inner,
  format: "AKAO",
  family: "akao",
});

/** An AKAO block: a sample set (length 0) or a sequence. */
export async function scanAkao(
  src: Source,
  off: number,
  ctx: ScanCtx,
  out: ScanResult,
): Promise<void> {
  const head = await src.read(off, 0x80);
  const p = pend(out);
  if (u16(head, 6) === 0) {
    const first = u32(head, 0x18);
    const n = (u32(head, 0x1c) || 0x100) - first;
    if (n <= 0 || n > 0x100 || u32(head, 0x14) > 0x80000) return;
    const set = parseAkaoSet(await src.read(off, 0x40 + n * 0x40 + u32(head, 0x14)), 0);
    if (set) p.sets.push({place: ctx.place(off), origin: ctx.origin, off, set});
    return;
  }
  addAkaoSong(await src.read(off, 0x10 + u16(head, 6)), 0, ctx.place(off), ctx.origin, off, out);
}

/** Queues the song at d[o] for pairing with a sample set; false when it isn't one. */
export function addAkaoSong(
  d: Uint8Array,
  o: number,
  where: Place,
  origin: string,
  offset: number,
  out: ScanResult,
): boolean {
  const song = parseAkaoSeq(d, o);
  if (!song?.seq.events.some((e) => e.kind === NOTE_ON)) return false;
  const found: FoundSeq = {...at(where, origin, offset), seq: song.seq};
  const stamp = Array.from(d.subarray(o + 10, o + 16), (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
  pend(out).songs.push({
    found,
    id: song.id,
    size: u16(d, o + 6) + 0x10,
    stamp,
    top: [...song.arts].reduce((m, a) => Math.max(m, a), -1),
    v1: song.version === 1,
  });
  out.seqs.push(found);
  return true;
}

export function addAkaoGlobal(
  set: AkaoSet,
  where: Place,
  origin: string,
  off: number,
  out: ScanResult,
): void {
  pend(out).globals.push({place: where, origin, off, set});
}

/** Groups copies of a song by id; the stamp most copies share names the song, sorted by it. */
function byId(songs: SongHit[]): {copies: SongHit[]; stamp: string; top: number}[] {
  const ids = new Map<number, SongHit[]>();
  for (const s of songs) ids.set(s.id, [...(ids.get(s.id) ?? []), s]);
  const out = [...ids.values()].map((copies) => {
    const n = new Map<string, number>();
    for (const c of copies) n.set(c.stamp, (n.get(c.stamp) ?? 0) + 1);
    let stamp = copies[0].stamp;
    for (const [s, c] of n) if (c > (n.get(stamp) ?? 0)) stamp = s;
    const main = copies.filter((c) => c.stamp === stamp);
    return {copies, stamp, top: main.reduce((m, c) => Math.max(m, c.top), -1)};
  });
  return out.sort((a, b) => a.stamp.localeCompare(b.stamp));
}

const buildName = (id: number, stamp: string): string =>
  `Song ${id} (19${stamp.slice(0, 2)}-${stamp.slice(2, 4)}-${stamp.slice(4, 6)} build)`;

function label(ids: ReturnType<typeof byId>, pick: number[]): void {
  for (let i = 0; i < ids.length; i++) {
    for (const c of ids[i].copies) {
      if (pick[i] >= 0) c.found.tag = pick[i];
      const name = c.stamp === ids[i].stamp ? `Song ${c.id}` : buildName(c.id, c.stamp);
      c.found.part = {set: name, name};
    }
  }
}

/**
 * An older build can have a number another song has now: it takes the name and set of the song it
 * matches.
 */
function renumbered(ids: ReturnType<typeof byId>, pick: number[]): void {
  // Builds differ in the volumes of their drum kits, but not in the samples and keys.
  const kit = (s: SongHit): string =>
    Object.entries(s.found.seq.instruments ?? {})
      .flatMap(([i, rs]) => rs.map((r) => [i, r.prog, r.min, r.max, r.key].join()))
      .join(" ");
  const kits = ids.map((g) => kit(g.copies.find((c) => c.stamp === g.stamp) ?? g.copies[0]));
  for (let i = 0; i < ids.length; i++) {
    for (const c of ids[i].copies) {
      const own = kit(c);
      if (c.stamp === ids[i].stamp || !own || own === kits[i]) continue;
      const k = kits.indexOf(own);
      if (k < 0) continue;
      const name = buildName(ids[k].copies[0].id, c.stamp);
      c.found.part = {set: name, name};
      if (pick[k] >= 0) c.found.tag = pick[k];
    }
  }
}

/** The guess for a source without the game's own pairing: build order mostly matches disc order. */
export function align(songs: {top: number}[], sets: {top: number}[]): number[] {
  const score = (s: number, k: number): number => {
    const d = sets[k].top - songs[s].top;
    return d === 0 ? 3 : d > 0 && d <= 3 ? 1 : -1e9;
  };
  const S = songs.length;
  const K = sets.length;
  const dp = Array.from({length: S + 1}, () => Array.from({length: K + 1}, () => 0));
  for (let s = S - 1; s >= 0; s--)
    for (let k = K - 1; k >= 0; k--)
      dp[s][k] = Math.max(dp[s + 1][k], dp[s][k + 1], score(s, k) + dp[s + 1][k + 1]);
  const pick = Array.from({length: S}, () => -1);
  for (let k = 0, s = 0; s < S && k < K;) {
    if (score(s, k) > 0 && score(s, k) + dp[s + 1][k + 1] === dp[s][k]) pick[s++] = k++;
    else if (dp[s + 1][k] === dp[s][k]) s++;
    else k++;
  }
  // Songs rebuilt later fall out of order: give them the closest set still free, else any that fits.
  const used = new Set(pick);
  for (let s = 0; s < S; s++) {
    if (pick[s] >= 0) continue;
    const fit = (k: number): number => sets[k].top - songs[s].top;
    const ks = [...sets.keys()]
      .filter((k) => fit(k) >= 0)
      .sort((a, b) => Number(used.has(a)) - Number(used.has(b)) || fit(a) - fit(b));
    if (ks.length === 0) continue;
    pick[s] = ks[0];
    used.add(ks[0]);
  }
  return pick;
}

const musicSets = (p: Pending): SetHit[] =>
  p.sets.filter((h) => h.set.first > 0 && h.set.first < MUSIC_FIRST);

/** The set a music set plays on top of: the last one at articulation 0 before it. */
function sharedSet(p: Pending, music: SetHit): SetHit | undefined {
  const all = p.sets.filter((g) => g.set.first === 0);
  return all.filter((g) => g.off < music.off).at(-1) ?? all[0];
}

/** What the game's own pairing needs: the sectors of the sets in their file, and the songs. */
export function musicSongs(
  out: ScanResult,
): {shared: number; sets: number[]; songs: RoomSong[]} | undefined {
  const p = pending.get(out);
  const music = p ? musicSets(p) : [];
  const shared = p && music.length > 0 ? sharedSet(p, music[0]) : undefined;
  if (!p || !shared) return undefined;
  const sector = (h: SetHit): number => h.place.inner / 2048;
  const songs = p.songs
    .filter((s) => !s.v1)
    .map(({id, size, found}) => ({id, size, offset: found.offset, inner: found.inner}));
  return {shared: sector(shared), sets: music.map(sector), songs};
}

/** Builds a bank per music set, on top of the shared set at articulation 0. */
// Each song gets the set the game gives it (`game`: song id → set), else the best guess.
export function finishAkao(out: ScanResult, game = new Map<number, number>()): void {
  const p = pending.get(out);
  if (!p) return;
  pending.delete(out);
  const music = musicSets(p);
  for (let k = 0; k < music.length; k++) {
    const h = music[k];
    const base = sharedSet(p, h);
    const b = akaoBank(base ? [base.set, h.set] : [h.set]);
    out.banks.push({
      ...at(h.place, h.origin, h.off),
      ...b,
      mvol: 127,
      vbFrom: "inline",
      fit: 1,
      tag: k,
    });
  }
  for (let j = 0; j < p.globals.length; j++) {
    const g = p.globals[j];
    if (g.set.first > 0) continue;
    out.banks.push({
      ...at(g.place, g.origin, g.off),
      ...akaoBank([g.set]),
      mvol: 127,
      vbFrom: "inline",
      fit: 1,
      tag: music.length + j,
    });
  }
  const v2 = byId(p.songs.filter((s) => !s.v1));
  const guess = align(
    v2,
    music.map((h) => h.set),
  );
  const pick = v2.map((s, i) => game.get(s.copies[0].id) ?? guess[i]);
  label(v2, pick);
  renumbered(v2, pick);
  const v1 = byId(p.songs.filter((s) => s.v1));
  const base = p.globals.findIndex((g) => g.set.first === 0);
  const over = p.globals.findIndex((g) => g.set.first > 0);
  if (base >= 0 && over >= 0) {
    const g = p.globals[over];
    out.banks.push({
      ...at(g.place, g.origin, g.off),
      ...akaoBank([p.globals[base].set, g.set]),
      mvol: 127,
      vbFrom: "inline",
      fit: 1,
      tag: music.length + p.globals.length,
    });
  }
  const pickV1 = (seq: Sequence): number =>
    base < 0
      ? -1
      : over >= 0 && fitsOverlay(seq, p.globals[base].set, p.globals[over].set)
        ? music.length + p.globals.length
        : music.length + base;
  label(
    v1,
    v1.map((g) => pickV1(g.copies[0].found.seq)),
  );
}

/** The pitches or key ranges each instrument of a song plays. */
function playedKeys(seq: Sequence): Map<number, Set<number>> {
  const prog = new Map<number, number>();
  const keys = new Map<number, Set<number>>();
  for (const e of seq.events) {
    if (e.kind === PROGRAM) prog.set(e.ch, e.a);
    else if (e.kind === NOTE_ON && e.b) {
      const p = prog.get(e.ch) ?? 0;
      keys.set(p, (keys.get(p) ?? new Set()).add(e.a));
    }
  }
  for (const rs of Object.values(seq.instruments ?? {}))
    for (const r of rs) keys.set(r.prog, (keys.get(r.prog) ?? new Set()).add(r.key ?? -1 - r.min));
  return keys;
}

/** Whether the overlay's samples overwrite those of base instrument p. */
function overwritten(p: number, base: AkaoSet, over: AkaoSet): boolean {
  const a = base.arts[p - base.first];
  return !!a && a.start >= over.dest && a.start < over.dest + over.samples.length;
}

/**
 * A song wants the overlay when it plays overlay instruments, each on one key (sampled phrases),
 * and none of the base instruments whose samples the overlay overwrites.
 */
export function fitsOverlay(seq: Sequence, base: AkaoSet, over: AkaoSet): boolean {
  let hit = false;
  for (const [p, ks] of playedKeys(seq)) {
    if (p >= over.first && p <= over.top) {
      if (ks.size > 1) return false;
      hit = true;
    } else if (overwritten(p, base, over)) return false;
  }
  return hit;
}
