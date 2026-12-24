// Damages recorded discs (see replay.ts) and runs them through scan, library, export and playback.
// Usage: bun scripts/tools/fuzz-formats.ts [RUNS] [NAME] [FIRST] | bun scripts/tools/fuzz-formats.ts one NAME SEED
import {readdir} from "node:fs/promises";
import {join} from "node:path";
import {meterOf} from "@psx/formats/meter";
import {type FileScan, scanFile} from "@psx/scan/files";
import type {Job} from "@psx/scan/manifest";
import {readVox} from "@psx/scan/mgs-voice";
import {readXa} from "@psx/scan/xa-scan";
import {seqToMidi} from "../../src/export/midi";
import {renderSong} from "../../src/export/render";
import {bankToSf2} from "../../src/export/sf2";
import {gridOf, transcript} from "../../src/export/transcript";
import {Library, type SongEntry} from "../../src/library/library";
import {songBank} from "../../src/player/song-bank";
import {decodeMgs} from "../../src/scan/mgs-decode";
import {fixedStore, loadSlice, type Patch, type Slice, SLICES, sliceFile} from "./disc-slice";

const HANG = 20000;
const SLOW = 6000;
const BIG = 2 ** 31;
const JOBS = 40;

/** Numbers below n, the same ones for the same seed. */
function dice(seed: number): (n: number) => number {
  let x = Math.imul(seed + 1, 0x9e3779b1) | 1;
  return (n) => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) % Math.max(1, n);
  };
}
type Dice = ReturnType<typeof dice>;

/** Bytes to write over good ones: a byte, an extreme number, a blank run or a run of noise. */
function damage(below: Dice): Uint8Array {
  const kind = below(5);
  if (kind === 0) return Uint8Array.of(below(256));
  if (kind === 1) return Uint8Array.of([0, 1, 0x7f, 0x80, 0xff][below(5)]);
  const wide = [0, 1, -1, 0x7fff, 0x8000, 0xffff, 0x7fffffff, 0x80000000][below(8)];
  if (kind === 2) return new Uint8Array(Uint32Array.of(wide).buffer).slice(0, 2 + 2 * below(2));
  const run = new Uint8Array(4 << below(10));
  return kind === 3 ? run.fill(below(2) * 255) : run.map(() => below(256));
}

/** Writes at an offset in the disc's data, over as many sectors as it takes. */
function* spread(offset: number, bytes: Uint8Array): Generator<Patch> {
  for (let i = 0; i < bytes.length;) {
    const at = offset + i;
    const n = Math.min(bytes.length - i, 2048 - (at % 2048));
    yield {at: Math.floor(at / 2048) * 2352 + 24 + (at % 2048), bytes: bytes.subarray(i, i + n)};
    i += n;
  }
}

interface Case {
  jobs: Job[];
  patches: Patch[];
}

/** Seed 0 is the disc as it is; others damage some of its music, files or directories. */
function plan(s: Slice, seed: number): Case {
  if (seed === 0) return {jobs: s.manifest.jobs, patches: []};
  const below = dice(seed);
  const from = below(s.manifest.jobs.length);
  const jobs = s.manifest.jobs.slice(from, from + JOBS);
  const hits: [number, Uint8Array][] = [];
  for (let n = 1 + below(6); n > 0; n--) {
    const near = below(4) && jobs.length > 0;
    const base = near ? jobs[below(jobs.length)].offset : s.starts[below(s.starts.length)] * 2048;
    hits.push([base + below(16 << below(12)), damage(below)]);
  }
  // A job whose signature is gone would only be swept past.
  const kept = jobs.filter((j) =>
    hits.every(([o, b]) => o >= j.offset + 4 || o + b.length <= j.offset),
  );
  return {jobs: kept, patches: hits.flatMap(([o, b]) => [...spread(o, b)])};
}

type Report = (what: string, e: unknown) => void;

async function attempt<T>(
  what: string,
  report: Report,
  f: () => T | Promise<T>,
): Promise<T | undefined> {
  try {
    return await f();
  } catch (e) {
    report(what, e);
    return undefined;
  }
}

/** Plays a song's first seconds and exports all of it. */
async function trySong(s: SongEntry, lib: Library, render: boolean, report: Report): Promise<void> {
  const {seq, timeline} = s;
  if (!Number.isFinite(timeline.duration)) report("song length", timeline.duration);
  const odd = seq.events.find((e) => !(e.delta >= 0 && Number.isFinite(e.a + e.b + e.ch)));
  if (odd) report("song", "bad event in " + s.name.replace(/.*\./, "") + " " + JSON.stringify(odd));
  await attempt("midi", report, () => seqToMidi(seq));
  await attempt("transcript", report, () => transcript(seq, gridOf(s.label, meterOf(seq))));
  const bank = lib.bank(s.bankId)?.bank;
  if (!bank || !render) return;
  const own = seq.instruments ? songBank(bank, seq.instruments) : bank;
  const pcm = await attempt("render", report, () => renderSong(seq, own, {reverbType: 3}, 3));
  if (pcm && ![...pcm.L, ...pcm.R].every(Number.isFinite))
    report("render", "sound with a bad number");
}

async function tryTracks(found: FileScan, below: Dice, report: Report): Promise<void> {
  const tracks = (found.tracks ?? []).filter((t) => t.sectors < 4000);
  const t = tracks[below(tracks.length)];
  if (t?.xa) await attempt("xa", report, () => readXa(t));
  if (t?.vox)
    await attempt("vox", report, async () => {
      const v = await readVox(t);
      return decodeMgs(v.channels, v.parts);
    });
}

async function runCase(s: Slice, seed: number, report: Report): Promise<void> {
  const {jobs, patches} = plan(s, seed);
  const below = dice(seed + 0x10000);
  const f = sliceFile(s, patches);
  const store = fixedStore({...s.manifest, jobs});
  const found = await attempt("scan", report, () => scanFile(f, [f], () => {}, undefined, store));
  if (!found) return;
  if (found.warning) report("finish", found.warning);
  const lib = new Library();
  await attempt("library", report, () => lib.add(s.name, found.kind, found, undefined, found.tags));
  const played = new Set([0, 1, 2].map(() => below(lib.songs.length)));
  for (const [i, song] of lib.songs.entries()) await trySong(song, lib, played.has(i), report);
  for (const b of lib.banks.slice(0, 8)) await attempt("sf2", report, () => bankToSf2(b.bank));
  await tryTracks(found, below, report);
}

const text = (e: unknown): string => {
  if (!(e instanceof Error)) return String(e);
  const from = e.stack?.split("\n").find((l) => /\/(packages|src)\//.test(l)) ?? "";
  return e.message + " " + (from.match(/(?:packages|src)\/[^):]+:\d+/)?.[0] ?? "");
};

/** The child: one line before each case, and one for each problem. */
async function child(path: string, first: number, end: number): Promise<void> {
  const s = await loadSlice(path);
  for (let seed = first; seed < end; seed++) {
    console.log("case " + seed);
    const from = performance.now();
    await runCase(s, seed, (what, e) =>
      console.log("bad " + what + ": " + text(e).replace(/\n/g, " ")),
    );
    if (performance.now() - from > SLOW) console.log("bad slow");
    if (process.memoryUsage().rss > BIG) {
      Bun.gc(true);
      if (process.memoryUsage().rss > BIG) console.log("bad memory");
    }
  }
}

type Problems = Map<string, {count: number; seed: number}>;

/** Runs a child until it ends or hangs; the seed after the last one it started. */
async function watch(path: string, first: number, end: number, found: Problems): Promise<number> {
  const p = Bun.spawn(["bun", import.meta.path, "child", path, String(first), String(end)], {
    stdout: "pipe",
    stderr: "ignore",
  });
  let seed = first - 1;
  const note = (what: string) => {
    const was = found.get(what);
    found.set(what, {count: (was?.count ?? 0) + 1, seed: was?.seed ?? seed});
  };
  let hung = false;
  const alarm = () => setTimeout(() => ((hung = true), p.kill()), HANG);
  let timer = alarm();
  let rest = "";
  for await (const part of p.stdout.pipeThrough(new TextDecoderStream())) {
    clearTimeout(timer);
    timer = alarm();
    const lines = (rest + part).split("\n");
    rest = lines.pop()!;
    for (const l of lines) {
      if (l.startsWith("case ")) seed = Number(l.slice(5));
      else if (l.startsWith("bad ")) note(l.slice(4).replace(/(?<![\w:])-?\d+/g, "N"));
    }
  }
  clearTimeout(timer);
  const code = await p.exited;
  if (hung) note("HANG");
  else if (code !== 0) note("CRASH " + code);
  return seed + 1;
}

async function fuzzDisc(name: string, first: number, end: number): Promise<number> {
  const found: Problems = new Map();
  for (let at = first; at < end;) at = await watch(join(SLICES, name), at, end, found);
  console.log(name + ": " + (end - first) + " cases, " + found.size + " kinds of problem");
  for (const [what, {count, seed}] of found)
    console.log(`  ${count} x ${what} (first: seed ${seed})`);
  return found.size;
}

const [mode = "200", ...rest] = process.argv.slice(2);
if (mode === "child") await child(rest[0], Number(rest[1]), Number(rest[2]));
else if (mode === "one") {
  const s = await loadSlice(join(SLICES, rest[0]));
  console.log(plan(s, Number(rest[1])));
  await runCase(s, Number(rest[1]), (what, e) => console.log(what, e));
} else {
  const [name = "", first = "0"] = rest;
  const todo = (await readdir(SLICES)).filter((n) => n.includes(name)).sort();
  let bad = 0;
  // Two children at most: more of them once froze the machine.
  const lane = async () => {
    for (let n = todo.shift(); n; n = todo.shift())
      bad += await fuzzDisc(n, Number(first), Number(first) + Number(mode));
  };
  await Promise.all([lane(), lane()]);
  process.exit(bad ? 1 : 0);
}
