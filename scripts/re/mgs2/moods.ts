// Which of F9, FA and FB does each song's start level (F8) equal? See docs/konami-mgs2.md.
// usage: bun moods.ts FILE@SECTOR... (a music section and the sector of its song block)
const LEVELS = [0xf9, 0xfa, 0xfb];

for (const arg of process.argv.slice(2)) {
  const [path = "", sector = "0"] = arg.split("@");
  const file = new Uint8Array(await Bun.file(path).arrayBuffer());
  const d = file.subarray(Number(sector) * 2048);
  const view = new DataView(d.buffer, d.byteOffset, d.length);
  console.log(path);
  for (let song = 0; song < view.getUint32(0, true); song++) {
    const start = view.getUint32(4 + song * 4, true);
    const equal = LEVELS.map(() => 0);
    let tracks = 0;
    for (let k = 0; k < 32; k++) {
      const first = new Map<number, number>();
      let notes = 0;
      // Track offsets count from the song block, not from the song.
      for (let p = view.getUint32(start + k * 4, true); p + 4 <= d.length; p += 4) {
        const [, , level = 0, command = 0xff] = d.subarray(p, p + 4);
        if (command === 0xff) break;
        if (command < 0x80) notes++;
        if (command >= 0xf8 && command <= 0xfc && !first.has(command)) first.set(command, level);
      }
      if (!notes || !first.has(0xf8) || !first.has(0xfb)) continue;
      tracks++;
      LEVELS.forEach((c, i) => {
        if (first.get(c) === first.get(0xf8)) equal[i] = (equal[i] ?? 0) + 1;
      });
    }
    const list = LEVELS.map((c, i) => `${c.toString(16)} ${equal[i]}/${tracks}`);
    console.log(`  song ${song}: ${tracks ? list.join(", ") : "no levels"}`);
  }
}
