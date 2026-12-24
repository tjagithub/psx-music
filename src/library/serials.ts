// Disc serial → title, type, region, developer: a table the user builds with scripts/tools/serials.ts
// (from api.serialstation.com) into public/serials.local.json. It is not part of the repo.

export interface SerialInfo {
  /** Title of this serial (a disc or demo), when the service knows it. */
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
  /** Day of the lookup (YYYY-MM-DD). */
  fetched: string;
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

/** Loads the table if the user built one; false when there is none. */
export async function loadSerials(url = "./serials.local.json"): Promise<boolean> {
  try {
    const r = await fetch(url);
    if (!r.ok) return false;
    const data = (await r.json()) as Record<string, SerialInfo>;
    for (const [k, v] of Object.entries(data)) table.set(k, v);
    return table.size > 0;
  } catch {
    return false;
  }
}

export const serialInfo = (serial?: string): SerialInfo | undefined =>
  serial ? table.get(serial) : undefined;
