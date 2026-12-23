// Writes files of a disc image to a folder. Usage: bun extract.ts IMAGE OUTDIR PATH-REGEX
import {listIso} from "@psx/disc/iso9660";
import {openDisc} from "@psx/scan/sources";

const [image, out, pattern] = process.argv.slice(2);
const disc = await openDisc(Bun.file(image));
if (!disc) throw new Error("not a disc image");
const files = await listIso((o, n) => disc.src.read(o, n));
for (const f of files) {
  if (!new RegExp(pattern, "i").test(f.path)) continue;
  await Bun.write(
    out + "/" + f.path.replace(/^.*\//u, ""),
    await disc.src.read(f.lba * 2048, f.size),
  );
  console.log(f.path, f.size);
}
