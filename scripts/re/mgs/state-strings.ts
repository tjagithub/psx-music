// Usage: bun scripts/re/mgs/state-strings.ts SAV PATTERN...  Lists where ASCII patterns sit in a DuckStation state.
const [sav, ...pats] = process.argv.slice(2);
const raw = Buffer.from(await Bun.file(sav).arrayBuffer());
const frames: Buffer[] = [];
for (let i = raw.indexOf("28b52ffd", 0, "hex"); i >= 0; i = raw.indexOf("28b52ffd", i + 4, "hex"))
  try {
    frames.push(Buffer.from(Bun.zstdDecompressSync(raw.subarray(i))));
  } catch {}
const st = frames.find((f) => f.indexOf("\u0003\0\0\0SPU", 0, "latin1") >= 0)!;
console.log(
  "frames",
  frames.map((f) => f.length),
  "state",
  st.length,
);
for (const p of pats)
  for (let i = st.indexOf(p, 0, "latin1"); i >= 0; i = st.indexOf(p, i + 1, "latin1"))
    console.log(
      p,
      i.toString(16),
      JSON.stringify(
        st
          .subarray(Math.max(0, i - 16), i + 48)
          .toString("latin1")
          .replaceAll(/[^\x20-\x7E]/g, "."),
      ),
    );
