// Square's hMPK: a bank and its MIDI song in one block (Parasite Eve 2).
import {parseMpk, parseMpkMidi} from "@psx/formats/mpk";
import {vbFit} from "@psx/formats/vab";
import type {FoundBank, ScanCtx, ScanResult} from "../types";
import {type Finder, fnv, found} from "../finder";
import type {Source} from "../sources";
type Scan = (src: Source, off: number, ctx: ScanCtx, out: ScanResult) => Promise<void>;

/** Tone-table hash of each hMPK bank, and whether its own body holds every sample it plays. */
const mpkInfo = new WeakMap<FoundBank, {sig: number; whole: boolean}>();

async function scanMpk(src: Source, off: number, ctx: ScanCtx, out: ScanResult): Promise<void> {
  const head = await src.read(off, 0x800);
  const m = parseMpk(head, 0);
  if (!m) return;
  const seq = parseMpkMidi(await src.read(off + m.midiOff, m.midiSize), 0);
  // optilint-disable-next-line typed-array-subarray -- own buffer, so it can be transferred
  const vb = (await src.read(off + m.bodyOff, m.bank.bodySize)).slice();
  const where = ctx.place(off);
  const bank: FoundBank = {
    ...found(where, {format: m.bank.format, family: "mpk"}, ctx.origin, off),
    programs: m.bank.programs,
    vagOffsets: m.bank.vagOffsets,
    vagSizes: m.bank.vagSizes,
    mvol: 127,
    vb,
    vbFrom: "inline",
    fit: vbFit(vb, 0, m.bank),
    tag: off,
  };
  mpkInfo.set(bank, {
    sig: fnv(head.subarray(0x14, m.toneEnd)),
    whole: m.needs <= m.bank.bodySize,
  });
  out.banks.push(bank);
  if (seq)
    out.seqs.push({
      ...found(where, {format: "Square MIDI", family: "mpk"}, ctx.origin, off),
      seq,
      title: "BGM " + m.songId,
      tag: off,
    });
}

// A few hMPK banks carry only the start of their samples: the game reuses a twin bank's, so the song takes the twin.
function borrowMpk(out: ScanResult): void {
  const full = new Map<number, FoundBank>();
  for (const b of out.banks) {
    const i = mpkInfo.get(b);
    if (i?.whole) full.set(i.sig, b);
  }
  out.banks = out.banks.filter((b) => {
    const i = mpkInfo.get(b);
    const twin = i && !i.whole ? full.get(i.sig) : undefined;
    if (!twin) return true;
    for (const s of out.seqs) if (s.family === "mpk" && s.tag === b.tag) s.tag = twin.tag;
    return false;
  });
}

const BY_SIG: Record<string, Scan> = {hMPK: scanMpk};

export const mpk: Finder = {
  name: "mpk",
  version: 1,
  sigs: Object.keys(BY_SIG),
  start: (src, ctx, out) => ({
    hit: (off, sig) => BY_SIG[sig](src, off, ctx, out),
    finish: () => borrowMpk(out),
  }),
};
