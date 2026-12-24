// Builds the local glyph table from MGS discs: bun scripts/tools/mgs-glyphs.ts IMAGE...
// Names each glyph the discs use through data/konami/kcej/metal-gear-solid/glyphs; writes public/mgs-glyphs.local.json.
import {listIso} from "@psx/disc/iso9660";
import {radioTexts} from "@psx/formats/mgs-radiotext";
import {type MgsFont} from "@psx/formats/mgs-font";
import {scanFile} from "@psx/scan/files";
import {findFont} from "@psx/scan/mgs-fontres";
import {openDisc} from "@psx/scan/sources";

const images = process.argv.slice(2);
if (images.length === 0) throw new Error("usage: mgs-glyphs.ts IMAGE...");
const table = (await Bun.file(
  new URL("../../data/konami/kcej/metal-gear-solid/glyphs/mgs-glyphs.json", import.meta.url),
).json()) as {
  glyphs: Record<string, string>;
};

/** Looks a glyph (72 hex) up by its md5 and keeps every hit. */
class Hashed extends Map<string, string> {
  readonly found: Record<string, string> = {};
  override get(key: string) {
    const bytes = Uint8Array.from(key.match(/../g)!.map((h) => parseInt(h, 16)));
    const ch = table.glyphs[new Bun.CryptoHasher("md5").update(bytes).digest("hex")];
    if (ch !== undefined) this.found[key] = ch;
    return ch;
  }
}

const names = new Hashed();
for (const image of images) {
  const disc = (await openDisc(Bun.file(image)))!;
  const files = await listIso((o: number, n: number) => disc.src.read(o, n));
  const read = async (lba: number, n: number) => disc.src.read(lba * 2048, n * 2048);
  const font = await findFont(files, read, names);
  await scanFile(new File([Bun.file(image)], image.replace(/^.*\//, "")), [], () => {}, names);
  const rf = files.find((f) => /RADIO\.DAT$/i.test(f.path));
  if (rf && font)
    radioTexts(await disc.src.read(rf.lba * 2048, rf.size), {...font, names} as MgsFont);
}
await Bun.write(
  new URL("../../public/mgs-glyphs.local.json", import.meta.url),
  JSON.stringify(names.found),
);
console.log(Object.keys(names.found).length, "glyphs named");
