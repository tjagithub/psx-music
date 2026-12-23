// Counts how many glyph bitmaps of each MGS disc the names table can name.
// Usage: bun glyph-census.ts TABLE.json OUTDIR IMAGE...  (OUTDIR gets one used-glyph list per disc)
import {listIso} from "@psx/disc/iso9660";
import {glyphKey, GLYPH_BYTES, type MgsFont} from "@psx/formats/mgs-font";
import {radioTexts} from "@psx/formats/mgs-radiotext";
import {findFont} from "@psx/scan/mgs-fontres";
import {scanFile} from "@psx/scan/files";
import {openDisc} from "@psx/scan/sources";

const [table, outDir, ...images] = process.argv.slice(2);
const json = (await Bun.file(table).json()) as Record<string, string>;

class Spy extends Map<string, string> {
  hit = new Set<string>();
  miss = new Set<string>();
  override get(k: string) {
    const v = super.get(k);
    (v === undefined ? this.miss : this.hit).add(k);
    return v;
  }
}
const spy = () => new Spy(Object.entries(json));

for (const image of images) {
  const disc = (await openDisc(Bun.file(image)))!;
  const files = await listIso((o: number, n: number) => disc.src.read(o, n));
  const read = async (lba: number, n: number) => disc.src.read(lba * 2048, n * 2048);
  const page = new Spy();
  const font = await findFont(files, read, page);
  let shared = "none";
  if (font?.shared) {
    const n = font.shared.length / GLYPH_BYTES;
    const keys = new Set<string>();
    for (let i = 0; i < n; i++) keys.add(glyphKey(font.shared, i * GLYPH_BYTES));
    const named = [...keys].filter((k) => json[k] !== undefined).length;
    shared = `${n} slots, ${keys.size} distinct, ${named} named`;
  }
  const clips = spy();
  await scanFile(new File([Bun.file(image)], image.replace(/^.*\//, "")), [], () => {}, clips);
  const radio = spy();
  const rf = files.find((f) => /RADIO\.DAT$/i.test(f.path));
  if (rf && font)
    radioTexts(await disc.src.read(rf.lba * 2048, rf.size), {...font, names: radio} as MgsFont);
  const used = [...clips.hit, ...clips.miss, ...radio.hit, ...radio.miss];
  await Bun.write(
    `${outDir}/${image.replace(/^.*\//, "")}.json`,
    JSON.stringify([...new Set(used)]),
  );
  const f = (s: Spy) => `${s.hit.size} named, ${s.miss.size} unknown`;
  console.log(image.replace(/^.*\//, ""));
  console.log("  shared page:", shared);
  console.log("  clip subtitles:", f(clips));
  console.log("  RADIO.DAT:", rf ? f(radio) : "no file");
}
