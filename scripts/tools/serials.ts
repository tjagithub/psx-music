// Builds public/serials.local.json (gitignored) from api.serialstation.com for each disc under DIRs.
// Usage: bun scripts/tools/serials.ts DIR... [--refresh]  (known serials are kept unless --refresh)
import {discSerial} from "@psx/scan/files";
import {type SerialInfo, toSerialInfo} from "../../src/library/serials";

const API = "https://api.serialstation.com/v1";
const OUT = new URL("../../public/serials.local.json", import.meta.url).pathname;
const args = Bun.argv.slice(2);
const refresh = args.includes("--refresh");
const dirs = args.filter((a) => !a.startsWith("--"));
if (dirs.length === 0) throw new Error("usage: bun scripts/tools/serials.ts DIR... [--refresh]");

const out = Bun.file(OUT);
const table: Record<string, SerialInfo> = (await out.exists()) ? await out.json() : {};
const found = new Map<string, string>();
for (const dir of dirs)
  for await (const p of new Bun.Glob("**/*.{bin,BIN,chd,CHD,iso,ISO,img,IMG}").scan({
    cwd: dir,
    absolute: true,
  })) {
    if (/\(Track 0*(?:[2-9]|\d{2,})\)/i.test(p)) continue;
    const boot = await discSerial(Bun.file(p)).catch(() => null);
    if (boot?.serial && !found.has(boot.serial)) found.set(boot.serial, p);
  }

async function get(path: string): Promise<any> {
  const r = await fetch(API + path, {headers: {"User-Agent": "psx-music serial lookup"}});
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(path + ": HTTP " + r.status);
  return r.json();
}

let looked = 0;
let failed = 0;
const today = new Date().toISOString().slice(0, 10);
for (const [serial, p] of found) {
  if (table[serial] && !refresh) continue;
  const id = serial.replace("-", "");
  try {
    // optilint-disable-next-line await-in-loop -- one request at a time, to go easy on the service
    const title = await get("/title-ids/" + id);
    const releases = title && (await get("/releases/?title_id=" + id));
    const gameId = title?.games?.[0]?.id;
    const game = gameId && (await get("/games/" + gameId));
    table[serial] = toSerialInfo(title, releases, game, today);
    looked++;
  } catch (e) {
    failed++;
    console.error(serial, p.replace(/^.*\//, ""), String(e));
  }
}

const sorted = Object.fromEntries(Object.entries(table).sort(([a], [b]) => a.localeCompare(b)));
await Bun.write(OUT, JSON.stringify(sorted, null, 1) + "\n");
for (const [serial, p] of found) {
  const i = table[serial];
  const what = i?.name
    ? i.name
      + " ("
      + [i.type, i.regions?.join("/"), i.developers?.[0]].filter(Boolean).join(", ")
      + ")"
    : "not known to the service";
  console.log(serial.padEnd(11), what, "←", p.replace(/^.*\//, ""));
}
console.log(found.size + " discs, " + looked + " looked up, " + failed + " failed → " + OUT);
