// Compiles packages/disc/src/lzma.c into lzma-wasm.ts. Needs Emscripten (brew install emscripten).
import {mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {$} from "bun";

const src = join(import.meta.dir, "../../packages/disc/src");
const dir = await mkdtemp(join(tmpdir(), "lzma-"));
const wasm = join(dir, "lzma.wasm");
await $`emcc -O3 --no-entry -sALLOW_MEMORY_GROWTH -sINITIAL_HEAP=65536 -sSTACK_SIZE=16384 -sSTANDALONE_WASM -o ${wasm} ${join(src, "lzma.c")}`;
const bytes = await Bun.file(wasm).bytes();
const imports = WebAssembly.Module.imports(new WebAssembly.Module(bytes));
if (imports.length > 0) throw new Error("unexpected imports: " + JSON.stringify(imports));
const text = Buffer.from(bytes).toString("base64");
await Bun.write(
  join(src, "lzma-wasm.ts"),
  `// Built from lzma.c by scripts/tools/build-lzma.ts: do not edit.\nexport const LZMA_WASM =\n  "${text}";\n`,
);
await rm(dir, {recursive: true});
console.log("lzma-wasm.ts: " + bytes.length + " bytes of WebAssembly");
