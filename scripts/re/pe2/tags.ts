// Counts 4-byte tags of the form 'h' + 3 capitals (hSPK...) and lists the first offsets. Usage: bun tags.ts FILE
const d = new Uint8Array(await Bun.file(process.argv[2]).arrayBuffer());
const up = (c: number) => c >= 0x41 && c <= 0x5a;
const m = new Map<string, number[]>();
for (let i = 0; i + 4 <= d.length; i++) {
  if (d[i] !== 0x68 || !up(d[i + 1]) || !up(d[i + 2]) || !up(d[i + 3])) continue;
  const t = String.fromCharCode(d[i], d[i + 1], d[i + 2], d[i + 3]);
  m.set(t, [...(m.get(t) ?? []), i]);
}
for (const [t, l] of [...m].sort((a, b) => b[1].length - a[1].length).slice(0, 30))
  console.log(
    t,
    l.length,
    "mod2048:",
    [...new Set(l.map((x) => x % 2048))].slice(0, 6).join(","),
    l
      .slice(0, 6)
      .map((x) => x.toString(16))
      .join(" "),
  );
