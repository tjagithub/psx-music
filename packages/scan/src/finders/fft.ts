// Final Fantasy Tactics: smds songs and wds sample banks.
import {u32} from "@psx/disc/bytes";
import {parseSmds, parseWds} from "@psx/formats/fft";
import {vbFit} from "@psx/formats/vab";
import type {ScanCtx, ScanResult} from "../types";
import type {Source} from "../sources";
import {type Finder, found} from "../finder";

type Scan = (src: Source, off: number, ctx: ScanCtx, out: ScanResult) => Promise<void>;

async function scanSmds(src: Source, off: number, ctx: ScanCtx, out: ScanResult): Promise<void> {
  const r = parseSmds(await src.read(off, 1 << 16), 0);
  if (!r) return;
  const extra = {format: "FFT smds", family: "fft"};
  const title = /^music_?\d+(\.mid)?$/i.test(r.title ?? "") ? undefined : r.title;
  out.seqs.push({
    ...found(ctx.place(off), extra, ctx.origin, off),
    seq: r.seq,
    title,
    tag: r.wdsId,
  });
}

async function scanWds(src: Source, off: number, ctx: ScanCtx, out: ScanResult): Promise<void> {
  const head = await src.read(off, 0x30);
  const hdr = u32(head, 0x10);
  if (hdr > 0x4000) return;
  const b = parseWds(await src.read(off, hdr + 16), 0);
  if (!b) return;
  // optilint-disable-next-line typed-array-subarray -- own buffer, so it can be transferred
  const vb = (await src.read(off + b.headerSize, b.bodySize)).slice();
  out.banks.push({
    ...found(ctx.place(off), {format: b.format, family: "fft"}, ctx.origin, off),
    programs: b.programs,
    vagOffsets: b.vagOffsets,
    vagSizes: b.vagSizes,
    mvol: 127,
    vb,
    vbFrom: "inline",
    fit: vbFit(vb, 0, b),
    tag: b.tag,
  });
}

const BY_SIG: Record<string, Scan> = {smds: scanSmds, dwds: scanWds, "wds ": scanWds};

export const fft: Finder = {
  name: "fft",
  version: 1,
  sigs: Object.keys(BY_SIG),
  start: (src, ctx, out) => ({
    hit: (off, sig) => BY_SIG[sig](src, off, ctx, out),
  }),
};
