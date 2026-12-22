// Builds the local glyph table: bun scripts/tools/mgs-glyphs.ts CHARACTERS.py
// Reads "<72 hex>": '<char>' lines; writes public/mgs-glyphs.local.json (git-ignored).
const [src] = process.argv.slice(2);
if (!src) throw new Error("usage: mgs-glyphs.ts CHARACTERS.py");
const names: Record<string, string> = {};
for (const m of (await Bun.file(src).text()).matchAll(/"([0-9a-f]{72})":\s*'(.)'/gu)) {
  names[m[1]] = m[2];
}
await Bun.write(
  new URL("../../public/mgs-glyphs.local.json", import.meta.url),
  JSON.stringify(names),
);
console.log(Object.keys(names).length, "glyphs");
