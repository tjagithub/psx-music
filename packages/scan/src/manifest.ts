import {ascii} from "@psx/disc/bytes";
import {type DiscFile, type Finder, fnv} from "./finder";
import type {Source} from "./sources";

/** One signature the sweep found: the finder that parses it and where it is on the disc. */
export interface Job {
  finder: string;
  sig: string;
  offset: number;
}

/** What a sweep of a disc found. It holds no parsed data, so parser fixes never make it stale. */
export interface Manifest {
  /** The sweep that wrote it; another sweep's manifest is not used. */
  sweep: string;
  jobs: Job[];
}

/** Keeps manifests between scans. */
export interface ManifestStore {
  get(id: string): Promise<Manifest | undefined>;
  put(id: string, m: Manifest): Promise<void>;
}

/** Raise when the sweep or the files it skips change; new signatures count by themselves. */
const SWEEP = 1;

export const sweepId = (finders: Finder[]): string =>
  [SWEEP, ...finders.flatMap((f) => f.sigs.map((s) => f.name + ":" + s))].join(" ");

/** Names a disc by its serial, size and file list, so every image format of it shares one manifest. */
export function discId(serial: string | undefined, size: number, files: DiscFile[]): string {
  const list = files.map((f) => [f.path, f.offset, f.size].join(":")).join("\n");
  const hash = fnv(new TextEncoder().encode(size + "\n" + list));
  return (serial ?? "disc") + "-" + hash.toString(16).padStart(8, "0");
}

/** The disc's stored jobs, when this sweep wrote them and every signature is still in its place. */
export async function knownJobs(
  store: ManifestStore,
  id: string,
  sweep: string,
  src: Source,
): Promise<Job[] | null> {
  const m = await store.get(id);
  if (m?.sweep !== sweep) return null;
  for (const j of m.jobs)
    // optilint-disable-next-line await-in-loop -- in disc order, so neighbours share a CHD hunk
    if (ascii(await src.read(j.offset, 4), 0, 4) !== j.sig) return null;
  return m.jobs;
}
