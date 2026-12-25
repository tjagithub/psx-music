// Metal Gear Solid 2 (PS2) codec scripts: CODEC.DAT. Layout: docs/konami-mgs2.md.
import {u16, u32} from "@psx/disc/bytes";
import {type Language, LANGUAGES, mgs2Text} from "./mgs2";

const u24 = (d: Uint8Array, p: number): number => u16(d, p) | (d[p + 2] << 16);

/** Commands by the hash of their name; "talk" is the one whose name is known. */
const VOICE = 0x01e658;
const TALK = 0x3b91eb;
const COMMAND = 0x60;
const BLOCK = 0x80;
/** Value types: a clip's sector in VOX.DAT, a hashed name and a line number. */
const CLIP = 0x0a;
const NAME = 0x06;
const LINE = 0x0e;
/** From a talk command's start to its line number, which every one on the disc has here. */
const LINE_AT = 20;

/** Speakers by name hash. The names are read from what they say, not from the data. */
const CAST: Record<number, string> = {
  0x9b1527: "Raiden",
  0x28dce6: "Snake",
  0x73aded: "Snake",
  0x4ab569: "Otacon",
  0x64b3f4: "Colonel",
  0x2386b3: "Rose",
  0x61ad7e: "Pliskin",
  0x1aef2a: "Stillman",
  0x55357e: "Emma",
  0xf642a0: "Mr. X",
  0xc7dce3: "Mr. X",
  0x9b68ae: "Ames",
  0xd69020: "President",
  0x9b9f27: "Mei Ling",
  0x1b9868: "SEAL radio",
  0xe65abf: "SEAL radio",
};

export interface CodecLine {
  who: string;
  text: string;
}
/** What is said over a clip, by language. */
export type CodecClip = Partial<Record<Language, CodecLine[]>>;

interface Script {
  /** Procedures: the top byte of a name is its language, from 1. */
  procs: {name: number; from: number; to: number}[];
  line: (i: number) => string | undefined;
}

/** The procedures in the table at p, [name u32][offset u32] up to a zero name; null if unsound. */
function procsAt(d: Uint8Array, p: number, end: number): Script["procs"] | null {
  const table: [number, number][] = [];
  for (; p + 8 <= end && u32(d, p); p += 8) table.push([u32(d, p), u32(d, p + 4)]);
  const code = p + 8;
  const procs = table.map(([name, o]) => {
    const from = code + o;
    return {name, from, to: from + 5 <= end ? from + 1 + u32(d, from + 1) : Infinity};
  });
  const sound = procs.every((x) => x.to <= end && d[x.from] === BLOCK);
  return sound && procs.length > 0 ? procs : null;
}

/** The lines after the code: [size][16][text offset][end], then an offset per line. */
function linesAfter(d: Uint8Array, p: number, end: number): Script["line"] {
  for (p = (p + 3) & ~3; p + 16 <= end && u32(d, p + 4) !== 16;) p += 4;
  if (p + 16 > end) return () => undefined;
  const text = p + u32(d, p + 8);
  const count = (u32(d, p + 8) - 16) / 4;
  return (i) =>
    i < count ? mgs2Text(d, text + (u32(d, p + 16 + i * 4) & 0x7fffffff), end) : undefined;
}

/** Scripts start on 16 bytes with the file's build time, the same in each. */
function* scriptsOf(d: Uint8Array): Generator<Script> {
  if (d.length < 32) return;
  const stamp = u32(d, 0);
  for (let p = 0, next: number; p < d.length; p = next) {
    for (next = p + 16; next < d.length && u32(d, next) !== stamp;) next += 16;
    const end = Math.min(next, d.length);
    const procs = procsAt(d, p + 8, end);
    if (procs) yield {procs, line: linesAfter(d, procs.at(-1)!.to, end)};
  }
}

/** The name of the command at p when it lies in the procedure and ends in its 0. */
const commandAt = (d: Uint8Array, p: number, to: number): number => {
  const end = p + u16(d, p + 1);
  return end > p + 5 && end < to && d[end] === 0 ? u24(d, p + 3) : 0;
};

/** Hands over each run of lines a procedure says over one clip. */
function readProc(
  d: Uint8Array,
  s: Script,
  proc: Script["procs"][number],
  found: (clip: number, lines: CodecLine[]) => void,
): void {
  let lines: CodecLine[] = [];
  for (let p = proc.from; p + 12 <= proc.to; p++) {
    if (d[p] !== COMMAND) continue;
    const name = commandAt(d, p, proc.to);
    if (name === VOICE && d[p + 8] === CLIP) found(u24(d, p + 9), (lines = []));
    if (name !== TALK || d[p + 8] !== NAME || d[p + LINE_AT] !== LINE) continue;
    const text = s.line(u16(d, p + LINE_AT + 1));
    if (text !== undefined) lines.push({who: CAST[u24(d, p + 9)] ?? "Unknown", text});
  }
}

const length = (l: CodecLine[] = []): number => l.reduce((n, x) => n + x.text.length, 0);

/** What is said over each clip, by its sector in VOX.DAT; empty when d is not CODEC.DAT. */
export function parseCodec(d: Uint8Array): Map<number, CodecClip> {
  const runs = new Map<number, Map<Language, CodecLine[][]>>();
  for (const s of scriptsOf(d))
    for (const proc of s.procs) {
      const lang = LANGUAGES[(proc.name >>> 24) - 1];
      if (!lang) continue;
      readProc(d, s, proc, (clip, lines) => {
        const by = runs.get(clip) ?? new Map<Language, CodecLine[][]>();
        by.set(lang, [...(by.get(lang) ?? []), lines]);
        runs.set(clip, by);
      });
    }
  // a clip can be reused under other lines, such as "..."; the fullest are its own
  const fullest = (l: CodecLine[][]) => l.reduce((a, b) => (length(b) > length(a) ? b : a));
  return new Map(
    [...runs].map(([clip, by]) => [
      clip,
      Object.fromEntries([...by].map(([lang, l]) => [lang, fullest(l)])) as CodecClip,
    ]),
  );
}
