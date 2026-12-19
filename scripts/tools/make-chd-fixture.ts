// Rebuilds tests/data/tiny.chd with chdman. Usage: bun scripts/tools/make-chd-fixture.ts WORKDIR
import {CHD_FIXTURE, chdTracks} from "../../tests/chd-fixture";

const dir = process.argv[2];
if (!dir) throw new Error("usage: bun scripts/tools/make-chd-fixture.ts WORKDIR");
const {data, audio} = chdTracks();
const sectors = data.length / 2352;
const msf = (f: number) =>
  [Math.floor(f / 4500), Math.floor(f / 75) % 60, f % 75]
    .map((x) => String(x).padStart(2, "0"))
    .join(":");
await Bun.write(dir + "/tiny.bin", new Blob([data as BlobPart, audio as BlobPart]));
await Bun.write(
  dir + "/tiny.cue",
  `FILE "tiny.bin" BINARY\n  TRACK 01 MODE2/2352\n    INDEX 01 00:00:00\n  TRACK 02 AUDIO\n    INDEX 01 ${msf(sectors)}\n`,
);
const p = Bun.spawnSync(["chdman", "createcd", "-f", "-i", dir + "/tiny.cue", "-o", CHD_FIXTURE], {
  stdout: "ignore",
  stderr: "pipe",
});
if (p.exitCode) throw new Error("chdman failed: " + p.stderr.toString().split("\r").pop());
console.log("wrote", CHD_FIXTURE, Bun.file(CHD_FIXTURE).size, "bytes");
