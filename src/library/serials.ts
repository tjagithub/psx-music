// Disc serial → title and type from redump.info (data/redump/titles.json, scripts/tools/titles.ts).
// A user's public/serials.local.json (scripts/tools/serials.ts, not in the repo) adds developers.

export interface SerialInfo {
  /** Title of this serial (a disc or demo), when it is known. */
  name?: string;
  /** "Game", "Demo"… */
  type?: string;
  /** The game it belongs to, its franchise and companies. */
  game?: string;
  franchise?: string;
  developers?: string[];
  publishers?: string[];
  regions?: string[];
  edition?: string;
  /** Day of the lookup (YYYY-MM-DD), for an entry of the user's table. */
  fetched?: string;
}

type Named = {name?: string};
interface Title {
  name?: string;
  content_type?: string;
}
interface Releases {
  items?: {regions?: string[]; edition?: string}[];
}
interface Game extends Named {
  franchises?: Named[];
  developers?: Named[];
  publishers?: Named[];
}

const names = (l?: Named[]): string[] | undefined => {
  const n = (l ?? []).flatMap((x) => (x.name ? [x.name] : []));
  return n.length > 0 ? n : undefined;
};

/** One table entry from the service's title-id, releases and game answers (null when not found). */
export function toSerialInfo(
  title: Title | null,
  releases: Releases | null,
  game: Game | null,
  fetched: string,
): SerialInfo {
  const items = releases?.items ?? [];
  const regions = [...new Set(items.flatMap((r) => r.regions ?? []))];
  const info: SerialInfo = {
    name: title?.name,
    type: title?.content_type,
    game: game?.name,
    franchise: names(game?.franchises)?.[0],
    developers: names(game?.developers),
    publishers: names(game?.publishers),
    regions: regions.length > 0 ? regions : undefined,
    edition: items[0]?.edition,
    fetched,
  };
  return Object.fromEntries(Object.entries(info).filter(([, v]) => v !== undefined)) as SerialInfo;
}

const table = new Map<string, SerialInfo>();

/** Titles by type, then serial. Loaded on demand, as it is larger than the rest of the app. */
async function bundled(): Promise<Record<string, Record<string, string>>> {
  return (await import("../../data/redump/titles.json")).default.titles;
}

async function local(url: string): Promise<Record<string, SerialInfo>> {
  const r = await fetch(url);
  return r.ok ? r.json() : {};
}

/** Loads the bundled titles and the user's own table, whose entries win; false when neither loads. */
export async function loadSerials(url = "./serials.local.json"): Promise<boolean> {
  const [titles, own] = await Promise.all([
    bundled().catch(() => ({})),
    local(url).catch(() => ({})),
  ]);
  for (const [type, bySerial] of Object.entries(titles))
    for (const [serial, name] of Object.entries(bySerial)) table.set(serial, {name, type});
  for (const [serial, info] of Object.entries(own))
    table.set(serial, {...table.get(serial), ...info});
  return table.size > 0;
}

export const serialInfo = (serial?: string): SerialInfo | undefined =>
  serial ? table.get(serial) : undefined;
