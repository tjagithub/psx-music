// Rebuilds tests/data/tiny-dvd.chd with chdman. Usage: bun scripts/tools/make-dvd-fixture.ts WORKDIR
import {$} from "bun";
import {DVD_FIXTURE, dvdImage} from "../../tests/dvd-fixture";

const dir = process.argv[2];
if (!dir) throw new Error("usage: bun scripts/tools/make-dvd-fixture.ts WORKDIR");
await Bun.write(dir + "/tiny.iso", dvdImage() as Uint8Array<ArrayBuffer>);
await $`chdman createdvd -f -i ${dir}/tiny.iso -o ${DVD_FIXTURE}`.quiet();
console.log("wrote", DVD_FIXTURE, Bun.file(DVD_FIXTURE).size, "bytes");
