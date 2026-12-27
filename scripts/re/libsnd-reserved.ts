// Census of the bytes Sony's Sound Artist Tool manual (Aug 1998, p. 4-3 to 4-7) calls reserved, and of
// the NRPNs on its p. 4-26, in recorded discs. Usage: bun scripts/re/libsnd-reserved.ts [NAME]
import {readdir} from "node:fs/promises";
import {join} from "node:path";
import {ascii, u16} from "@psx/disc/bytes";
import {CC, LOOP_START, parseSeq, type SeqEvent} from "@psx/formats/seq";
import {parseVh, vhSize} from "@psx/formats/vab";
import {loadSlice, SLICES, sliceFile} from "../tools/disc-slice";

interface Tally {
  files: number;
  discs: Set<string>;
  values: Map<string, number>;
}
const tallies = new Map<string, Tally>();
const totals: Record<string, number> = {VAB: 0, SEQ: 0, VAG: 0};
let disc = "";

/** Counts one file's values for a field; zeros are left out. */
function note(field: string, values: string[]): void {
  if (values.length === 0) return;
  const t = tallies.get(field) ?? {files: 0, discs: new Set<string>(), values: new Map()};
  tallies.set(field, t);
  t.files++;
  t.discs.add(disc);
  for (const v of new Set(values)) t.values.set(v, (t.values.get(v) ?? 0) + 1);
}

const hexAt = (d: Uint8Array, o: number, n: number): string[] => {
  const b = d.subarray(o, o + n);
  return b.some(Boolean) ? [[...b].map((x) => x.toString(16).padStart(2, "0")).join("")] : [];
};

function vab(d: Uint8Array): void {
  const h = parseVh(d);
  if (!h) return;
  totals.VAB++;
  note("VAB header 16-17", hexAt(d, 16, 2));
  note("VAB header 24 (we: volume)", hexAt(d, 24, 1));
  note("VAB header 25 (we: pan)", hexAt(d, 25, 1));
  note("VAB header 26-27", hexAt(d, 26, 2));
  note("VAB header 28-31", hexAt(d, 28, 4));
  const used = Array.from({length: 128}, (_, i) => 32 + i * 16).filter((o) => d[o] > 0);
  const progs = (o: number, n: number) => used.flatMap((p) => hexAt(d, p + o, n));
  note("program 2 (we: priority)", progs(2, 1));
  note("program 3 (we: mode)", progs(3, 1));
  note("program 5", progs(5, 1));
  note("program 6-7 (attribute)", progs(6, 2));
  note("program 8-15", progs(8, 8));
  const tones: number[] = [];
  for (let o = 2080; o < 2080 + h.ps * 512; o += 32) if (u16(d, o + 22) > 0) tones.push(o);
  const all = (o: number, n: number) => tones.flatMap((t) => hexAt(d, t + o, n));
  note("tone 14-15", all(14, 2));
  note("tone 24-31", all(24, 8));
  note("tone 1 (mode)", all(1, 1));
  note(
    "tone 12/13 bend differs",
    tones.filter((t) => d[t + 12] !== d[t + 13]).map((t) => d[t + 12] + "/" + d[t + 13]),
  );
}

/** What follows each loop start that has no count in CC6. */
function countless(events: SeqEvent[]): string[] {
  return events.flatMap((e, i) => {
    if (e.kind !== LOOP_START || e.a !== 0) return [];
    const n = events[i + 1];
    return [n?.kind === CC ? "cc" + n.a + "=" + n.b : "no cc"];
  });
}

function nrpns(events: SeqEvent[]): void {
  const msb = new Map<number, number>();
  const lsb = new Map<number, number>();
  const sent: string[] = [];
  for (const e of events) {
    if (e.kind !== CC) continue;
    if (e.a === 99) msb.set(e.ch, e.b);
    if (e.a === 98) lsb.set(e.ch, e.b);
    if (e.a === 6 && msb.has(e.ch))
      sent.push(msb.get(e.ch) + "/" + (lsb.get(e.ch) ?? "-") + "=" + e.b);
  }
  note("loop start without CC6 count, next event", countless(events));
  note("NRPN 99/98=6", sent);
}

function seq(d: Uint8Array): void {
  for (const s of parseSeq(d, 0, false)) {
    totals.SEQ++;
    nrpns(s.events);
  }
}

function vag(d: Uint8Array): void {
  totals.VAG++;
  note("VAG 8-11", hexAt(d, 8, 4));
  note("VAG 20-31", hexAt(d, 20, 12));
}

/** Data bytes at an offset of the disc, without the sector headers. */
async function read(f: Blob, offset: number, size: number): Promise<Uint8Array> {
  const out = new Uint8Array(size);
  const first = Math.floor(offset / 2048);
  const count = Math.ceil((offset + size) / 2048) - first;
  const raw = new Uint8Array(await f.slice(first * 2352, (first + count) * 2352).arrayBuffer());
  for (let i = 0; i < count; i++) {
    const from = i * 2048 - (offset % 2048);
    const sector = raw.subarray(i * 2352 + 24, i * 2352 + 24 + 2048);
    out.set(
      sector.subarray(Math.max(0, -from), Math.max(0, Math.min(2048, size - from))),
      Math.max(0, from),
    );
  }
  return out;
}

for (const name of (await readdir(SLICES)).filter((x) => x.includes(process.argv[2] ?? ""))) {
  // optilint-disable-next-line await-in-loop -- one disc in memory at a time
  const s = await loadSlice(join(SLICES, name));
  disc = s.name;
  const f = sliceFile(s);
  const seen = new Set<string>();
  for (const {offset} of s.manifest.jobs) {
    // optilint-disable-next-line await-in-loop -- small reads from memory
    let d = await read(f, offset, 48);
    const sig = ascii(d, 0, 4);
    if (sig !== "pBAV" && sig !== "pQES" && sig !== "VAGp") continue;
    const size = sig === "pBAV" ? vhSize(Math.min(128, u16(d, 18))) : sig === "pQES" ? 1 << 19 : 48;
    // optilint-disable-next-line await-in-loop -- small reads from memory
    if (size > 48) d = await read(f, offset, size);
    const id = String(Bun.hash(d.subarray(0, 8192)));
    if (seen.has(id)) continue;
    seen.add(id);
    if (sig === "pBAV") vab(d);
    else if (sig === "pQES") seq(d);
    else vag(d);
  }
}

console.log("files without copies:", totals);
for (const [field, t] of [...tallies].sort((a, b) => a[0].localeCompare(b[0]))) {
  const top = [...t.values].sort((a, b) => b[1] - a[1]).slice(0, 14);
  console.log(
    "\n"
      + field
      + ": "
      + t.files
      + " files, "
      + t.discs.size
      + " discs, "
      + t.values.size
      + " values",
  );
  console.log("  " + top.map(([v, n]) => v + " x" + n).join(", "));
  if (t.discs.size <= 8) console.log("  " + [...t.discs].join("; "));
}
