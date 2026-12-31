// Builds data/redump/titles.json (disc serial to title, by type) from redump.info datfiles.
// Usage: bun scripts/tools/titles.ts DAT...  (download them by hand from redump.info/downloads)
const OUT = new URL("../../data/redump/titles.json", import.meta.url).pathname;
const TYPES: Record<string, string> = {
  Games: "Game",
  Demos: "Demo",
  Coverdiscs: "Cover disc",
  "Bonus Discs": "Bonus disc",
  Applications: "Application",
  "Add-Ons": "Add-on",
  Preproduction: "Prototype",
};
const ENTITIES: Record<string, string> = {amp: "&", lt: "<", gt: ">", quot: '"', apos: "'"};

interface Entry {
  title: string;
  type: string;
  /** Lower wins: a serial's own disc before a variant of it (-P, GH), a prototype last. */
  rank: number;
}

const dats = Bun.argv.slice(2);
if (dats.length === 0) throw new Error("usage: bun scripts/tools/titles.ts DAT...");

const unescape = (s: string) =>
  s
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&(amp|lt|gt|quot|apos);/g, (_, n: string) => ENTITIES[n]);
const field = (xml: string, tag: string) =>
  unescape(new RegExp("<" + tag + ">([^<]*)").exec(xml)?.[1] ?? "");
/** "Final Fantasy VII (Europe) (Disc 1)" without the notes in brackets. */
const bare = (s: string) => s.replace(/(?: \([^()]*(?:\([^()]*\)[^()]*)*\))+$/, "");
/** "Lost World, The: Jurassic Park" to "The Lost World: Jurassic Park". */
const inOrder = (s: string) =>
  s
    .replace(/^([^:]+), (The|An?|Der|Die|Das|De|Les?|La|El|Los|Las|Una|Il?|O)(?=:|$)/, "$2 $1")
    .replace(/^([^:]+), L'(?=:|$)/, "L'$1");

const best = new Map<string, Entry>();
const clashes = new Map<string, Set<string>>();
const versions: string[] = [];
let games = 0;
for (const path of dats) {
  const xml = await Bun.file(path).text();
  versions.push(field(xml, "description"));
  for (const [, game] of xml.matchAll(/<game (.*?)<\/game>/gs)) {
    games++;
    const category = field(game, "category");
    const type = TYPES[category] ?? category;
    const title = inOrder(bare(field(game, "description")));
    for (const s of field(game, "serial").split(",")) {
      const m = /^([A-Z]{4})[ -](\d{5})(.*)$/.exec(s.trim());
      if (!m) continue;
      const serial = m[1] + "-" + m[2];
      const rank = (type === "Prototype" ? 2 : 0) + (m[3] ? 1 : 0);
      const old = best.get(serial);
      if (old && old.rank === rank && old.title !== title)
        clashes.set(serial, (clashes.get(serial) ?? new Set([old.title])).add(title));
      if (!old || rank < old.rank) best.set(serial, {title, type, rank});
    }
  }
}

const titles: Record<string, Record<string, string>> = {};
for (const [serial, {title, type}] of [...best].sort(([a], [b]) => (a < b ? -1 : 1)))
  (titles[type] ??= {})[serial] = title;
const head = {source: "https://redump.info", files: versions, titles};
await Bun.write(OUT, JSON.stringify(head, null, 2) + "\n");
console.log(games + " discs, " + best.size + " serials, " + clashes.size + " with several titles");
if (Bun.env.CLASHES) for (const [s, t] of clashes) console.log(s, [...t].join(" | "));
