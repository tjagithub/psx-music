import {akao} from "./finders/akao";
import {fft} from "./finders/fft";
import {konami} from "./finders/konami";
import {mgs} from "./finders/mgs";
import {mpk} from "./finders/mpk";
import {sony} from "./finders/sony";
import {sss} from "./finders/sss";
import {wess} from "./finders/wess";
import {wvd} from "./finders/wvd";
import {aad} from "./finders/aad";
import type {Finder} from "./finder";
import type {Source} from "./sources";
import {findHits} from "./sweep";
import type {ScanCtx, ScanResult} from "./types";

export type {Found, FoundBank, FoundSeq, FoundVag, Place, ScanCtx, ScanResult} from "./types";

/** Every supported format family. Finishing runs in this order (AKAO pairing must come last). */
export const FINDERS: Finder[] = [sony, wvd, fft, sss, mpk, konami, mgs, wess, aad, akao];

/** Finds and parses every sequence, bank and sample the given finders support in a source. */
export async function scanSource(
  src: Source,
  ctx: ScanCtx,
  finders: Finder[] = FINDERS,
): Promise<ScanResult> {
  const out: ScanResult = {banks: [], seqs: [], vags: []};
  const runs = finders.map((f) => f.start(src, ctx, out));
  const sigs = finders.flatMap((f, i) => f.sigs.map((s): [string, number] => [s, i]));
  const hits = await findHits(
    src,
    sigs.map(([s]) => s),
    ctx.onProgress,
  );
  for (let i = 0; i < hits.length; i++) {
    const [sig, run] = sigs[hits[i][1]];
    try {
      // optilint-disable-next-line await-in-loop -- results are appended in disc order
      await runs[run].hit(hits[i][0], sig);
    } catch {
      // Malformed or truncated data at a false-positive signature.
    }
    if (i % 32 === 0) ctx.onProgress?.(0.85 + (0.15 * i) / hits.length);
  }
  // optilint-disable-next-line await-in-loop -- finishing runs in order
  for (const r of runs) await r.finish?.();
  return out;
}
