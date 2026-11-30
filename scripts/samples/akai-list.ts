// List an Akai CD's partitions, volumes and file types. Usage: bun scripts/samples/akai-list.ts IMAGE
import {openDisc} from "../../src/scan/sources";
import {files, partitions} from "./akai";
const p = process.argv[2];
const disc = await openDisc(new File([Bun.file(p)], p.split("/").pop()!));
if (!disc) throw new Error("not a disc image: " + p);
const parts = await partitions(disc.src);
const types: Record<string, number> = {};
let first = "";
for (const pt of parts) {
  const fs = await files(disc.src, pt);
  for (const f of fs) types[f.type.toString(16)] = (types[f.type.toString(16)] ?? 0) + 1;
  first ||= fs
    .slice(0, 4)
    .map(
      (f) => f.volume + "/" + f.name + " t" + f.type.toString(16) + " " + f.size + "B @" + f.block,
    )
    .join("; ");
  console.log(
    "part",
    pt.index,
    "blocks",
    pt.blocks,
    "volumes",
    pt.volumes.length,
    "files",
    fs.length,
    pt.volumes
      .slice(0, 3)
      .map((v) => v.name)
      .join(", "),
  );
}
console.log("types", JSON.stringify(types));
console.log("first", first);
