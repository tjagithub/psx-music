// Writes a file's user data out of a disc image: bun extract.ts IMAGE NAME OUT
import {listIso} from "@psx/disc/iso9660";
import {openDisc} from "@psx/scan/sources";

const [image, name, out] = process.argv.slice(2);
const disc = (await openDisc(Bun.file(image)))!;
const files = await listIso((o: number, n: number) => disc.src.read(o, n));
const file = files.find((f) => f.path.toUpperCase().endsWith(name.toUpperCase()))!;
await Bun.write(out, await disc.src.read(file.lba * 2048, file.size));
console.log(file.path, file.size);
