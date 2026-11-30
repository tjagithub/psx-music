import {openDisc} from "../../../src/scan/sources";
import {u32} from "../../../src/formats/bytes";
// Dumps named files from the disc's directory records. Usage: bun extract.ts BIN OUTDIR NAME...
const disc = await openDisc(Bun.file(process.argv[2]));
const all = await disc!.src.read(0, Math.min(disc!.src.size, 80 << 20));
for (const name of process.argv.slice(4)) {
  for (let o = 33; o < all.length - 40; o++) {
    if (
      all[o] !== name.charCodeAt(0)
      || String.fromCharCode(...all.subarray(o, o + name.length)) !== name
      || all[o - 1] !== name.length
    )
      continue;
    const r = o - 33;
    const lba = u32(all, r + 2),
      size = u32(all, r + 10);
    const d = await disc!.src.read(lba * 2048, size);
    await Bun.write(process.argv[3] + "/" + name.replace(/;1$/, ""), d);
    console.log(name, "lba", lba, "size", size);
    break;
  }
}
