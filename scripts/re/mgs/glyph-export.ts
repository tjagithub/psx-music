// Writes the hash-keyed glyph table from a checked name table and the used-glyph lists.
// Usage: bun glyph-export.ts TABLE.json OUT.json USED.json...  (USED.json from glyph-census.ts)
const [table, out, ...used] = process.argv.slice(2);
const names = (await Bun.file(table).json()) as Record<string, string>;
const md5 = (hex: string) =>
  new Bun.CryptoHasher("md5")
    .update(Uint8Array.from(hex.match(/../g)!.map((h) => parseInt(h, 16))))
    .digest("hex");
const glyphs = new Map<string, string>();
for (const f of used) {
  for (const key of (await Bun.file(f).json()) as string[]) {
    const ch = names[key];
    if (ch === undefined) continue;
    const hash = md5(key);
    if (glyphs.get(hash) !== undefined && glyphs.get(hash) !== ch) throw new Error("clash " + hash);
    glyphs.set(hash, ch);
  }
}
const sorted = [...glyphs].sort(
  (a, b) => a[1].codePointAt(0)! - b[1].codePointAt(0)! || (a[0] < b[0] ? -1 : 1),
);
const lines = sorted.map(([h, c]) => `    "${h}": "${c}"`);
const head = {
  license: "CC0-1.0",
  key: "md5 of the 36-byte glyph: 12x12 pixels, 2 bits each, row by row, high bits first",
};
await Bun.write(
  out,
  JSON.stringify(head, null, 2).replace(/\n}$/, ',\n  "glyphs": {\n')
    + lines.join(",\n")
    + "\n  }\n}\n",
);
const chars = new Set(glyphs.values());
console.log(glyphs.size, "glyphs,", chars.size, "distinct characters");
