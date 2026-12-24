import {readSpum} from "../export/spum";
import {changedParsers} from "@psx/scan/scanner";
import type {FileFound} from "./plan";

export const isPack = (name: string): boolean => /\.spum$/i.test(name);

/** Why a disc in a pack should be packed again, if its parsers changed since. */
function stale(parsers?: Record<string, number>): string | undefined {
  if (!parsers) return "rebuild this pack: it does not say which parsers made it";
  const changed = changedParsers(parsers);
  if (changed.length === 0) return undefined;
  return "rebuild this pack: parsers changed since it was made (" + changed.join(", ") + ")";
}

/** What a pack holds, as if each of its discs had just been scanned. */
export async function openPack(f: File): Promise<FileFound[]> {
  const sources = await readSpum(new Uint8Array(await f.arrayBuffer()));
  return sources.map(({name, kind, banks, seqs, vags, tags, warning, parsers}, i) => ({
    t: "file",
    file: name,
    kind,
    banks,
    seqs,
    vags,
    tags,
    warning: [warning, stale(parsers)].filter(Boolean).join("; ") || undefined,
    more: i < sources.length - 1,
  }));
}
