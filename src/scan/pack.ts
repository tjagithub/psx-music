import {readSpum} from "../export/spum";
import type {FileFound} from "./plan";

export const isPack = (name: string): boolean => /\.spum$/i.test(name);

/** What a pack holds, as if each of its discs had just been scanned. */
export async function openPack(f: File): Promise<FileFound[]> {
  const sources = await readSpum(new Uint8Array(await f.arrayBuffer()));
  return sources.map(({name, kind, banks, seqs, vags, tags, warning}, i) => ({
    t: "file",
    file: name,
    kind,
    banks,
    seqs,
    vags,
    tags,
    warning,
    more: i < sources.length - 1,
  }));
}
