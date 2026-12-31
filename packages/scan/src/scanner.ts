import {akao} from "./finders/akao";
import {fft} from "./finders/fft";
import {kf4} from "./finders/kf4";
import {konami} from "./finders/konami";
import {mgs} from "./finders/mgs";
import {mgs2} from "./finders/mgs2";
import {mpk} from "./finders/mpk";
import {sh2} from "./finders/sh2";
import {sony} from "./finders/sony";
import {sss} from "./finders/sss";
import {wess} from "./finders/wess";
import {wvd} from "./finders/wvd";
import {aad} from "./finders/aad";
import type {Finder} from "./finder";
import type {Job} from "./manifest";
import type {Source} from "./sources";
import {findHits} from "./sweep";
import type {ScanCtx, ScanResult} from "./types";

export type {Found, FoundBank, FoundSeq, FoundVag, Place, ScanCtx, ScanResult} from "./types";

/** Every supported format family. Finishing runs in this order (AKAO pairing must come last). */
export const FINDERS: Finder[] = [
  sony,
  wvd,
  fft,
  sss,
  mpk,
  konami,
  sh2,
  kf4,
  mgs,
  mgs2,
  wess,
  aad,
  akao,
];

/** The share of the progress bar that the sweep takes. */
const SWEPT = 0.85;

/** Finds every signature of the given finders in a source, in disc order. */
export async function sweep(
  src: Source,
  onProgress?: (frac: number) => void,
  finders: Finder[] = FINDERS,
): Promise<Job[]> {
  const sigs = finders.flatMap((f) => f.sigs.map((sig) => ({finder: f.name, sig})));
  const hits = await findHits(
    src,
    sigs.map((s) => s.sig),
    (x) => onProgress?.(x * SWEPT),
  );
  return hits.map(([offset, i]) => ({...sigs[i], offset}));
}

const count = (r: ScanResult): string => [r.banks, r.seqs, r.vags].map((x) => x.length).join(" ");

/** The finders whose version is not the one that `parsers` records. */
export const changedParsers = (parsers: Record<string, number>): string[] =>
  Object.keys(parsers).filter((n) => FINDERS.find((f) => f.name === n)?.version !== parsers[n]);

/** Parses what the sweep found, then lets each finder finish. */
export async function parseJobs(
  src: Source,
  jobs: Job[],
  ctx: ScanCtx,
  finders: Finder[] = FINDERS,
): Promise<ScanResult> {
  const out: ScanResult = {banks: [], seqs: [], vags: []};
  const runs = new Map(finders.map((f) => [f.name, f.start(src, ctx, out)]));
  const parsers: Record<string, number> = {};
  for (const f of finders) if (f.edits) parsers[f.name] = f.version;
  /** Runs one step of a finder, and credits the finder if the step changed what is found. */
  const credit = async (name: string, step: () => Promise<void> | void): Promise<void> => {
    const before = count(out);
    try {
      await step();
    } finally {
      const f = finders.find((x) => x.name === name);
      if (f && count(out) !== before) parsers[name] = f.version;
    }
  };
  for (let i = 0; i < jobs.length; i++) {
    const {finder, offset, sig} = jobs[i];
    // Out of the try: a finder's failed read must not hide a cancel.
    ctx.signal?.throwIfAborted();
    try {
      // optilint-disable-next-line await-in-loop -- results are appended in disc order
      await credit(finder, () => runs.get(finder)?.hit(offset, sig));
    } catch {
      // Malformed or truncated data at a false-positive signature.
    }
    if (i % 32 === 0) ctx.onProgress?.(SWEPT + ((1 - SWEPT) * i) / jobs.length);
  }
  const failed: string[] = [];
  for (const [name, r] of runs) {
    ctx.signal?.throwIfAborted();
    try {
      // optilint-disable-next-line await-in-loop -- finishing runs in order
      await credit(name, () => r.finish?.());
    } catch {
      failed.push(name);
    }
  }
  // A cancel in the last step ends up in the catch above.
  ctx.signal?.throwIfAborted();
  out.parsers = parsers;
  if (failed.length > 0) out.warning = "some music could not be read (" + failed.join(", ") + ")";
  return out;
}

/** Finds and parses every sequence, bank and sample the given finders support in a source. */
export const scanSource = async (
  src: Source,
  ctx: ScanCtx,
  finders: Finder[] = FINDERS,
): Promise<ScanResult> => parseJobs(src, await sweep(src, ctx.onProgress, finders), ctx, finders);
