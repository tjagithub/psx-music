// Finds runs of code pointers (jump tables) in a PS1 executable. Usage: bun tables.ts EXE [MIN-LENGTH]
const d = await Bun.file(process.argv[2]).bytes();
const min = Number(process.argv[3] ?? 64);
const v = new DataView(d.buffer);
const base = v.getUint32(0x18, true) - 0x800;
const end = base + d.length;
const isCode = (x: number): boolean => x >= base + 0x800 && x < end && x % 4 === 0;
console.log("load", (base + 0x800).toString(16), "pc", v.getUint32(0x10, true).toString(16));
for (let i = 0x800; i + 4 <= d.length; i += 4) {
  let n = 0;
  while (i + n * 4 + 4 <= d.length && isCode(v.getUint32(i + n * 4, true))) n++;
  if (n < min) continue;
  console.log("table", (base + i).toString(16), n);
  const row = Array.from({length: n}, (_, k) => v.getUint32(i + k * 4, true).toString(16));
  for (let k = 0; k < n; k += 8) console.log("  +" + k.toString(16), row.slice(k, k + 8).join(" "));
  i += n * 4;
}
