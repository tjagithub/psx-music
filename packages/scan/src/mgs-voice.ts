import type {IsoFile} from "@psx/disc/iso9660";
import type {GlyphNames, MgsFont} from "@psx/formats/mgs-font";
import {
  clipSeconds,
  type MgsClipHead,
  parseClipHead,
  parseRadio,
  plainText,
  savedIn,
} from "@psx/formats/mgs";
import {type FoundTrack, openChd, voiceFacets, type VoxAudio} from "./cdda";
import {findFont} from "./mgs-fontres";
import {type Scene, sceneOf, scenesFor} from "./mgs-scenes";
import {MISC, stageCalls, type StageCalls, stageSet} from "./mgs-stages";
import {readMgs2} from "./mgs2-voice";
import {rawBin, rawChd, type RawReader} from "./sources";

const RAW = 2352;
const USER = 2048;
const CHUNK = 2048;
/** Sectors read for a clip's header and subtitles. */
const HEAD = 4;
const dirOf = (p: string): string => p.replace(/[^/]*$/, "");

export interface Clip {
  from: number;
  to: number;
  head: MgsClipHead;
}

/** Form 1 user data of n sectors from lba. */
async function user(raw: RawReader, lba: number, n: number): Promise<Uint8Array> {
  const r = await raw(lba, n);
  const d = new Uint8Array((r.length / RAW) * USER);
  for (let s = 0; s * RAW < r.length; s++)
    d.set(r.subarray(s * RAW + 24, s * RAW + 24 + USER), s * USER);
  return d;
}

const startsClip = (r: Uint8Array, o: number): boolean =>
  r[o + 24] === 0x10 && r[o + 25] === 8 && !r[o + 26] && !r[o + 27];

/** Clips of a chunk stream file: each starts a sector with chunk 0x10 and runs to the next. */
async function clipsOf(raw: RawReader, f: IsoFile, font?: MgsFont): Promise<Clip[]> {
  const n = Math.ceil(f.size / USER);
  const starts: number[] = [];
  for (let s = 0; s < n; s += CHUNK) {
    // optilint-disable-next-line await-in-loop -- one chunk at a time keeps memory bounded
    const r = await raw(f.lba + s, Math.min(CHUNK, n - s));
    for (let o = 0; o < r.length; o += RAW) if (startsClip(r, o)) starts.push(f.lba + s + o / RAW);
  }
  const heads = await Promise.all(
    starts.map((from, i) =>
      user(raw, from, Math.min(HEAD, (starts[i + 1] ?? f.lba + n) - from)).then((d) =>
        parseClipHead(d, font),
      ),
    ),
  );
  return starts.flatMap((from, i) => {
    const head = heads[i];
    return head ? [{from, to: starts[i + 1] ?? f.lba + n, head}] : [];
  });
}

/** Calls and saved contact names of the RADIO.DAT beside f whose voice offsets land on f's clips. */
async function callsFor(raw: RawReader, files: IsoFile[], f: IsoFile, clips: Clip[]) {
  const at = new Set(clips.map((c) => c.from - f.lba));
  const beside = files.filter((x) => x !== f && dirOf(x.path) === dirOf(f.path));
  // The game opens RADIO.DAT by name; other names fall back to a size-capped content test.
  const named = beside.filter((x) => /RADIO\.DAT$/i.test(x.path));
  const near = named.length > 0 ? named : beside.filter((x) => x.size < 16 << 20);
  for (const x of near) {
    // optilint-disable-next-line await-in-loop -- a few small files, read one at a time
    const d = (await user(raw, x.lba, Math.ceil(x.size / USER))).subarray(0, x.size);
    const calls = parseRadio(d);
    const refs = calls.flatMap((c) => c.clips);
    if (refs.length === 0 || refs.filter((r) => at.has(r)).length < refs.length * 0.9) continue;
    const names = new Map(savedIn(d, 0, d.length).map((s) => [s.freq, s.name]));
    const keep = (l: number[]) => l.filter((r) => at.has(r));
    return {
      names,
      calls: calls.map((c) => ({freq: c.freq, clips: keep(c.clips), intro: keep(c.intro)})),
    };
  }
  return null;
}

type FreqCalls = Map<number, {clips: Clip[]; intro: Clip[]}[]>;
type AddTrack = (c: Clip, part?: FoundTrack["part"]) => void;

/** Frequencies that play another's intro take its name. */
function nameByIntro(
  names: Map<number, string>,
  clips: Map<number, Set<Clip>>,
  intros: Map<number, Set<Clip>>,
): void {
  for (const [f, mine] of clips)
    for (const [g, intro] of intros)
      if (!names.has(f) && names.has(g) && [...mine].some((c) => intro.has(c)))
        names.set(f, names.get(g)!);
}

function countShared(mine: Set<Clip>, theirs: Set<Clip>): number {
  let shared = 0;
  for (const c of mine) if (theirs.has(c)) shared++;
  return shared;
}

/** The name of the frequency sharing most clips with f. */
function closestName(
  f: number,
  clips: Map<number, Set<Clip>>,
  names: Map<number, string>,
): string | undefined {
  const mine = clips.get(f)!;
  let best: string | undefined;
  let most = 0;
  for (const [g, theirs] of clips) {
    const n = names.get(g);
    if (!n || g === f) continue;
    const shared = countShared(mine, theirs);
    if (shared > most) [best, most] = [n, shared];
  }
  return best;
}

/** Names frequencies that save no contact: whose intro they play, else whom they share most with. */
function nameStragglers(perFreq: FreqCalls, saved: Map<number, string>): Map<number, string> {
  const names = new Map(saved);
  const clips = new Map(
    [...perFreq].map(([f, calls]) => [f, new Set(calls.flatMap((c) => c.clips))]),
  );
  const intros = new Map(
    [...perFreq].map(([f, calls]) => [f, new Set(calls.flatMap((c) => c.intro))]),
  );
  nameByIntro(names, clips, intros);
  for (let more = true; more;) {
    more = false;
    for (const f of clips.keys()) {
      if (names.has(f)) continue;
      const best = closestName(f, clips, names);
      if (!best) continue;
      names.set(f, best);
      more = true;
    }
  }
  return names;
}

const title = (s: string): string => s.toLowerCase().replaceAll(/\b\w/g, (c) => c.toUpperCase());
const cut = (s: string, n: number): string =>
  s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s;

const callTitle = (k: number | string, c: Clip): string =>
  k + (c.head.lines[0] ? " — " + cut(plainText(c.head.lines[0]), 48) : "");

/** The clips of each frequency's calls; a blank disc drops the offset 0 placeholder. */
function groupCalls(
  calls: {freq: number; clips: number[]; intro: number[]}[],
  byAt: Map<number, Clip>,
  blank: boolean,
): FreqCalls {
  const perFreq: FreqCalls = new Map();
  const pick = (l: number[]) => {
    const out: Clip[] = [];
    for (const r of l) if (r || !blank) out.push(byAt.get(r)!);
    return out;
  };
  for (const call of calls)
    perFreq.set(call.freq, [
      ...(perFreq.get(call.freq) ?? []),
      {clips: pick(call.clips), intro: pick(call.intro)},
    ]);
  return perFreq;
}

/** One contact's tracks: the first-call intro, the longer calls, then the single clips. */
function addContact(
  set: string,
  calls: {clips: Clip[]; intro: Clip[]}[],
  name: (c: Clip) => string,
  add: AddTrack,
): void {
  // Every call to a new contact repeats the first-call intro; list it once, first.
  const introSet = new Set(calls.flatMap((x) => x.intro));
  const intro = [...introSet];
  const numbered = calls.map((x, i) => ({
    k: i + 1,
    list: x.clips.filter((c) => !introSet.has(c)),
  }));
  if (intro.length > 1) for (const c of intro) add(c, {set, call: "first call", name: name(c)});
  else if (intro.length > 0)
    add(intro[0], {set, call: "first call", name: callTitle("first call", intro[0])});
  // Calls of one clip (often a whole conversation in one recording) go last, under "misc".
  for (const {k, list} of numbered.filter((x) => x.list.length > 1))
    for (const c of list) add(c, {set, call: callTitle(k, list[0]), name: name(c)});
  for (const {k, list} of numbered.filter((x) => x.list.length === 1))
    add(list[0], {set, call: "misc", bare: "call", name: callTitle(k, list[0])});
}

/** A file's clips grouped by codec call, then those no call plays. */
export function addCalls(
  f: IsoFile,
  clips: Clip[],
  found: NonNullable<Awaited<ReturnType<typeof callsFor>>>,
  name: (c: Clip) => string,
  add: AddTrack,
  ctx: {stages?: StageCalls; scenes: Scene[]},
): void {
  // Calls voiced on the other disc point every line at the blank clip at offset 0.
  const blank = found.calls.some((c) => c.clips.includes(0));
  const byAt = new Map(clips.map((c) => [c.from - f.lba, c]));
  const perFreq = groupCalls(found.calls, byAt, blank);
  const who = nameStragglers(perFreq, found.names);
  const inCall = new Set(found.calls.flatMap((c) => c.clips));
  const free = clips.filter((c) => !inCall.has(c.from - f.lba) && (c.from > f.lba || !blank));
  // The briefing's clips come first in the file, before the first one a call plays.
  const firstCalled = Math.min(...[...inCall].filter((o) => o > 0));
  const scene = new Map(free.map((c) => [c, sceneOf(ctx.scenes, c.from - f.lba, c.to - f.lba)]));
  const briefing = free.filter((c) => !scene.get(c) && c.from - f.lba < firstCalled);
  for (const c of free) if (scene.get(c)) add(c, {set: scene.get(c)!, name: name(c)});
  for (const c of briefing) add(c, {set: "Briefing", name: name(c)});
  for (const freq of [...perFreq.keys()].sort((a, b) => a - b)) {
    const caller = who.get(freq);
    const set = (freq / 100).toFixed(2) + (caller ? " — " + title(caller) : "");
    addContact(set, perFreq.get(freq)!, name, add);
  }
  addStages(
    f,
    free.filter((c) => !briefing.includes(c) && !scene.get(c)),
    name,
    add,
    ctx.stages,
  );
}

/** Clips by the stage whose script plays them, in stage order; the rest are Misc. */
function addStages(
  f: IsoFile,
  clips: Clip[],
  name: (c: Clip) => string,
  add: AddTrack,
  st?: StageCalls,
): void {
  const set = (c: Clip) =>
    st ? stageSet(st, c.from - f.lba) : {set: MISC, bare: "set" as const, rank: 0};
  const rows = clips.map((c) => ({c, ...set(c)}));
  for (const r of rows.sort((a, b) => a.rank - b.rank))
    add(r.c, {set: r.set, call: r.call, bare: r.bare, name: name(r.c)});
}

/** Every line a clip speaks, both subtitle tracks, one track a line. */
const subtitleOf = (h: MgsClipHead): string | undefined =>
  [h.cues, h.alt]
    .filter((c) => c.length)
    .map((c) => plainText(c.map((x) => x.text).join(" / ")))
    .join("\n") || undefined;

/** Voice and cutscene clips of MGS chunk stream files, grouped by codec call via RADIO.DAT. */
export async function findMgsVoice(
  raw: RawReader,
  files: IsoFile[],
  blob: Blob,
  origin: string,
  chd: boolean,
  first: number,
  names?: GlyphNames,
  serial?: string,
): Promise<FoundTrack[]> {
  const out: FoundTrack[] = [];
  const font = names && (await findFont(files, (lba, n) => user(raw, lba, n), names));
  for (const f of files) {
    if (f.size < 64 << 10) continue;
    // optilint-disable-next-line await-in-loop -- files are read one at a time
    if (!parseClipHead(await user(raw, f.lba, 1))) continue;
    const clips = await clipsOf(raw, f, font);
    const found = await callsFor(raw, files, f, clips);
    const name = (c: Clip): string => {
      const [a, b] = [c.head.cues[0]?.text, c.head.alt[0]?.text].map((s) => s && plainText(s));
      return (a && b ? a + " · " + b : (a ?? b)) ?? "Clip " + (clips.indexOf(c) + 1);
    };
    const add: AddTrack = (c, part) => {
      const vox = {
        path: f.path,
        from: c.from,
        to: c.to,
        channels: c.head.channels,
        file: {lba: f.lba, sectors: Math.ceil(f.size / USER)},
      };
      out.push({
        origin,
        name: part?.name ?? name(c),
        number: first + out.length,
        sectors: c.to - c.from,
        blob,
        at: 0,
        chd,
        rate: c.head.rate,
        duration: clipSeconds(c.head),
        folder: f.path,
        vox,
        ...voiceFacets(vox, c.head.rate),
        part,
        subtitle: subtitleOf(c.head),
        cues: c.head.cues.length > 0 ? c.head.cues : undefined,
        cuesAlt: c.head.alt.length > 0 ? c.head.alt : undefined,
      });
    };
    // optilint-disable-next-line await-in-loop -- files are read one at a time
    await group({raw, files, f, clips, found, name, add, serial});
  }
  return out;
}

interface Group {
  raw: RawReader;
  files: IsoFile[];
  f: IsoFile;
  clips: Clip[];
  found: Awaited<ReturnType<typeof callsFor>>;
  name: (c: Clip) => string;
  add: AddTrack;
  serial?: string;
}

/** Adds a file's clips: by call, scene and stage for VOX.DAT, plain otherwise. */
async function group({raw, files, f, clips, found, name, add, serial}: Group): Promise<void> {
  const pairs = new Map(clips.map((c) => [c.from - f.lba, c.to - f.lba]));
  const vox = /VOX\.DAT$/i.test(f.path);
  const stages = vox ? await stageCalls((lba, n) => user(raw, lba, n), files, pairs) : undefined;
  if (found) addCalls(f, clips, found, name, add, {stages, scenes: vox ? scenesFor(serial) : []});
  else if (stages) addStages(f, clips, name, add, stages);
  else for (const c of clips) add(c);
}

/** A clip's SPU-ADPCM audio chunks: stereo chunks hold the left half, then the right. */
export async function readVox(t: FoundTrack): Promise<VoxAudio> {
  const v = t.vox;
  if (!v) throw new Error("not an MGS clip");
  if (v.mgs2) return readMgs2(t);
  const raw = t.chd ? rawChd(await openChd(t.blob)) : rawBin(t.blob);
  const d = await user(raw, v.from, v.to - v.from);
  const parts: Uint8Array[] = [];
  for (let p = 0; p + 4 <= d.length;) {
    const size = d[p + 1] | (d[p + 2] << 8) | (d[p + 3] << 16);
    if (size < 4 || d[p] === 0xf0 || p + size > d.length) break;
    if (d[p] === 1) parts.push(d.subarray(p + 4, p + size));
    p += size;
  }
  return {channels: v.channels, parts};
}
