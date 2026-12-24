import type {IsoFile} from "@psx/disc/iso9660";

const SECTOR = 2048;
/** GCL integer: type 0x0a, then a u32 big-endian. A clip play is its start and end, back to back. */
const INT = 0x0a;
/** A clip more stages than this play is a general line, not one area's. */
const SHARED = 3;
/** The set of clips no stage plays, or that too many stages play. */
export const MISC = "Misc";
const TITLE = /- ([\x20-\x7E]{3,30}?) -\0/g;

export interface StageCalls {
  /** Stages in STAGE.DIR order. */
  order: string[];
  /** Area title a stage script holds (the lower-case one when it has two). */
  title: Map<string, string>;
  /** Stages whose scripts play the clip at this sector offset (start and end both match). */
  at: Map<number, Set<string>>;
  /** Stages that only name its start, with another end: used when no stage plays it exactly. */
  loose: Map<number, Set<string>>;
}

const u32 = (d: Uint8Array, p: number): number =>
  ((d[p] << 24) | (d[p + 1] << 16) | (d[p + 2] << 8) | d[p + 3]) >>> 0;

function titleOf(text: string): string | undefined {
  const all = [...text.matchAll(TITLE)].map((m) => m[1]);
  return all.find((t) => t !== t.toUpperCase()) ?? all[0];
}

/** Stage entries: u32 header size, then (name[4], 0, start sector) of 12 bytes each from offset 4. */
async function entries(read: Read, dir: IsoFile): Promise<{name: string; a: number; b: number}[]> {
  const total = Math.ceil(dir.size / SECTOR);
  const head = await read(dir.lba, 1);
  const size = new DataView(head.buffer, head.byteOffset).getUint32(0, true);
  const all = size > SECTOR ? await read(dir.lba, Math.ceil(size / SECTOR)) : head;
  const v = new DataView(all.buffer, all.byteOffset);
  const out: {name: string; a: number; b: number}[] = [];
  for (let o = 4; o + 12 <= size; o += 12) {
    const name = String.fromCharCode(...all.subarray(o, o + 4)).replaceAll("\0", "");
    out.push({name, a: v.getUint32(o + 8, true), b: total});
  }
  out.forEach((e, i) => (e.b = out[i + 1]?.a ?? total));
  return out;
}

type Read = (lba: number, n: number) => Promise<Uint8Array>;

/** Which stage scripts play which clips: pairs maps a clip's start offset to its end offset. */
export async function stageCalls(
  read: Read,
  files: IsoFile[],
  pairs: Map<number, number>,
): Promise<StageCalls | undefined> {
  const dir = files.find((f) => /(^|\/)STAGE\.DIR$/i.test(f.path));
  if (!dir) return undefined;
  const out: StageCalls = {order: [], title: new Map(), at: new Map(), loose: new Map()};
  for (const e of await entries(read, dir)) {
    if (e.b <= e.a || e.b > Math.ceil(dir.size / SECTOR)) continue;
    // optilint-disable-next-line await-in-loop -- one stage at a time keeps memory small
    note(out, e.name, await read(dir.lba + e.a, e.b - e.a), pairs);
  }
  return out;
}

/** Adds one stage script: its title and the clips it plays. */
function note(out: StageCalls, name: string, d: Uint8Array, pairs: Map<number, number>): void {
  if (!out.order.includes(name)) out.order.push(name);
  const t = titleOf(new TextDecoder("latin1").decode(d));
  if (t && !out.title.has(name)) out.title.set(name, t);
  for (const [k, exact] of playedIn(d, pairs)) {
    const m = exact ? out.at : out.loose;
    m.set(k, (m.get(k) ?? new Set()).add(name));
  }
}

/** Start offsets of the clips a script names, and whether the int after it is the clip's end. */
function* playedIn(d: Uint8Array, pairs: Map<number, number>): Generator<[number, boolean]> {
  for (let p = d.indexOf(INT); p >= 0 && p + 10 <= d.length; p = d.indexOf(INT, p + 1)) {
    const end = pairs.get(u32(d, p + 1));
    if (end !== undefined) yield [u32(d, p + 1), d[p + 5] === INT && u32(d, p + 6) === end];
  }
}

/**
 * A clip's set is the first stage that plays it; one that several play adds their titles as its
 * call.
 */
export function stageSet(
  s: StageCalls,
  at: number,
): {set: string; call?: string; bare?: "set"; rank: number} {
  const hit = s.at.get(at) ?? s.loose.get(at) ?? [];
  const names = [...hit].sort((a, b) => s.order.indexOf(a) - s.order.indexOf(b));
  const titles = [...new Set(names.map((n) => s.title.get(n) ?? n))];
  if (titles.length === 0 || titles.length > SHARED)
    return {set: MISC, bare: "set", rank: s.order.length};
  return {
    set: titles[0],
    call: titles.length > 1 ? titles.join(" / ") : undefined,
    rank: s.order.indexOf(names[0]),
  };
}
