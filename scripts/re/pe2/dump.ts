
// Extracts named ISO files to OUTDIR. Usage: bun dump.ts IMAGE OUTDIR NAME...
import { openDisc } from '/Volumes/dock/projects/psx-music/src/scan/sources';
import { listIso } from '/Volumes/dock/projects/psx-music/src/formats/iso9660';
const disc = (await openDisc(Bun.file(process.argv[2])))!;
const files = await listIso((o: number, n: number) => disc.src.read(o, n));
for (const name of process.argv.slice(4)) {
  const f = files.find((x) => x.path === name)!;
  await Bun.write(process.argv[3] + '/' + name, await disc.src.read(f.lba * 2048, f.size));
}
