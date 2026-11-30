// Counts the first 4 bytes at every 2048-byte sector start (and +16) that look like ASCII tags. Usage: bun sectags.ts FILE
const d = new Uint8Array(await Bun.file(process.argv[2]).arrayBuffer());
const pr = (c: number) => c >= 0x20 && c < 0x7f;
const m = new Map<string, number[]>();
for (let s = 0; s < d.length; s += 2048)
  for (const k of [0, 16]) {
    const i = s + k;
    if (![0, 1, 2, 3].every((j) => pr(d[i + j]))) continue;
    const t = String.fromCharCode(d[i], d[i + 1], d[i + 2], d[i + 3]) + "@" + k;
    m.set(t, [...(m.get(t) ?? []), i]);
  }
for (const [t, l] of [...m]
  .filter(([, l]) => l.length > 2)
  .sort((a, b) => b[1].length - a[1].length)
  .slice(0, 40))
  console.log(
    JSON.stringify(t),
    l.length,
    l
      .slice(0, 5)
      .map((x) => x.toString(16))
      .join(" "),
  );
