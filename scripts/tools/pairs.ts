// Loads several discs into one library and prints the bank each song is paired with.
// Usage: bun scripts/tools/pairs.ts IMAGE|CUE... (diff the output to check a pairing change)
import {scanFile} from "@psx/scan/files";
import {Library} from "../../src/library/library";

async function image(path: string): Promise<string> {
  if (!/\.cue$/i.test(path)) return path;
  const first = (await Bun.file(path).text()).match(/FILE\s+"([^"]+)"/i)?.[1];
  return path.replace(/[^/]*$/, "") + first;
}

const lib = new Library();
for (const arg of process.argv.slice(2)) {
  const path = await image(arg);
  const file = new File([Bun.file(path)], path.replace(/^.*\//u, ""));
  try {
    // optilint-disable-next-line await-in-loop -- one disc at a time keeps the drive reading in order
    const found = await scanFile(file, [file], () => {});
    lib.add(file.name, found.kind, found, undefined, found.tags);
  } catch (e) {
    console.error(file.name + ": " + (e as Error).message);
  }
}

for (const s of lib.songs) {
  const b = lib.bank(s.bankId);
  console.log(
    [s.origin, s.file, s.offset, s.label, b?.origin ?? "-", b?.file ?? "-", b?.offset ?? "-"].join(
      "\t",
    ),
  );
}
