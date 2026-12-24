// Lists the two-byte codes of RADIO.DAT text that no table names, with a line of context each.
// Usage: bun text-codes.ts TABLE.json IMAGE [LEAD-HEX...]
import {listIso} from "@psx/disc/iso9660";
import {GLYPH_BYTES, glyphKey} from "@psx/formats/mgs-font";
import {findFont} from "@psx/scan/mgs-fontres";
import {openDisc} from "@psx/scan/sources";

const [table, image, ...only] = process.argv.slice(2);
const names = new Map(Object.entries((await Bun.file(table).json()) as Record<string, string>));
const disc = (await openDisc(Bun.file(image)))!;
const files = await listIso((o: number, n: number) => disc.src.read(o, n));
const font = (await findFont(files, (l, n) => disc.src.read(l * 2048, n * 2048), names))!;
const rf = files.find((f) => /RADIO\.DAT$/i.test(f.path))!;
const d = await disc.src.read(rf.lba * 2048, rf.size);
const u16 = (p: number) => (d[p] << 8) | d[p + 1];
const isCall = (p: number) => {
  const f = u16(p);
  return f >= 14000 && f <= 14299 && d[p + 8] === 0x80 && d[p + 11] === 0xff;
};
const seen = new Map<string, {n: number; ctx: string[]}>();
for (let p = 0; p + 12 < d.length; p++) {
  if (!isCall(p)) continue;
  const end = Math.min(d.length, p + 9 + u16(p + 9));
  for (let q = p + 11; q + 4 < end;) {
    if (d[q] !== 0xff) {
      q++;
      continue;
    }
    const type = d[q + 1],
      to = q + 2 + u16(q + 2);
    if (type === 1) {
      const parts: string[] = [];
      const marks: {at: number; code: string}[] = [];
      for (let i = q + 14; i < to && d[i]; i++) {
        if (d[i] < 0x80) {
          parts.push(String.fromCharCode(d[i]));
          continue;
        }
        const [c, n] = [d[i], d[i + 1]];
        i++;
        if (c === 0x81 || c === 0xc1) parts.push(String.fromCharCode(0x3040 + n));
        else if (c === 0x82 || c === 0xc2) parts.push(String.fromCharCode(0x30a0 + n));
        else if (c === 0xc0) parts.push(String.fromCharCode(n));
        else if ((c >= 0x90 && c <= 0x95) || c === 0xb0 || c === 0xd0) {
          const slot = (c >= 0x90 && c <= 0x95 ? (c - 0x90) * 255 : 0) + n + 168;
          const ch = names.get(glyphKey(font.shared!, slot * GLYPH_BYTES));
          if (ch) parts.push(ch);
          else {
            marks.push({at: parts.length, code: c.toString(16) + "." + n.toString(16)});
            parts.push("⟦" + c.toString(16) + "." + n.toString(16) + "⟧");
          }
        } else if (c >= 0x96 && c <= 0x9b) {
          const at = end + ((c - 0x96) * 255 + n - 1) * GLYPH_BYTES;
          const ch = names.get(glyphKey(d, at));
          if (ch) parts.push(ch);
          else {
            marks.push({at: parts.length, code: c.toString(16) + "." + n.toString(16)});
            parts.push("⟦" + c.toString(16) + "." + n.toString(16) + "⟧");
          }
        } else {
          marks.push({at: parts.length, code: c.toString(16) + "." + n.toString(16)});
          parts.push("⟦" + c.toString(16) + "." + n.toString(16) + "⟧");
        }
      }
      const text = parts.join("");
      for (const m of marks) {
        const e = seen.get(m.code) ?? {n: 0, ctx: []};
        e.n++;
        if (e.ctx.length < 3 && !e.ctx.includes(text))
          e.ctx.push(
            text.slice(
              Math.max(0, text.indexOf("⟦" + m.code) - 14),
              text.indexOf("⟦" + m.code) + 20,
            ),
          );
        seen.set(m.code, e);
      }
    }
    q = type === 1 || type === 4 ? to : q + 4;
  }
  p = end - 1;
}
for (const [code, e] of [...seen].sort((a, b) => b[1].n - a[1].n))
  if (only.length === 0 || only.includes(code.split(".")[0]))
    console.log(code.padEnd(6), String(e.n).padStart(6), e.ctx.join("  |  "));
