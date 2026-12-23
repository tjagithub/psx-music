// Lists the effect table of each .se file in STAGE.DIR: bun seprobe.ts IMAGE
import {u32} from "@psx/disc/bytes";
import {listIso} from "@psx/disc/iso9660";
import {
  parseStageFolder,
  parseStageList,
  stageListSize,
  STAGE_SECTOR,
} from "@psx/formats/mgs-sound";
import {openDisc} from "@psx/scan/sources";

const disc = (await openDisc(Bun.file(process.argv[2])))!;
const read = (o: number, n: number) => disc.src.read(o, n);
const dir = (await listIso(read)).find((f) => /STAGE\.DIR/i.test(f.path))!;
const base = dir.lba * 2048;
const list = parseStageList(await read(base, stageListSize(await read(base, 4))));
for (const folder of list) {
  const table = await read(base + folder.offset, STAGE_SECTOR);
  for (const f of parseStageFolder(table, folder.offset)) {
    if (f.kind !== "se") continue;
    const d = await read(base + f.offset, f.size);
    const rows: string[] = [];
    for (let i = 0; i < 128; i++) {
      const p = i * 16;
      if (!d[p + 1]) continue;
      rows.push(
        `${128 + i}: pri ${d[p]} trk ${d[p + 1]} kind ${d[p + 2]} chr ${d[p + 3]} @${[4, 8, 12].map((o) => u32(d, p + o).toString(16))}`,
      );
    }
    console.log(folder.name, f.id, f.size, rows.length, "\n  " + rows.slice(0, 6).join("\n  "));
  }
}
