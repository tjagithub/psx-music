# MGS subtitle glyph table

Metal Gear Solid (PlayStation) draws subtitles from 12x12 bitmaps, not from a character set. `mgs-glyphs.json` names 1679 of them, so a tool can turn the bitmaps back into text. The table holds md5 hashes of the glyphs, not the glyphs, so it carries none of the game's font data. It is released under CC0 1.0.

Checked on SLPM-86111 (Japan), SLPM-86247 (Integral, Japan) and SLES-01370 (Europe): every glyph their subtitles use is named.

## Glyph

A glyph is 36 bytes: 12 x 12 pixels, 2 bits each, row by row, four pixels a byte, high bits first. The key is the md5 of those 36 bytes, in lowercase hex.

## Where the glyphs are

- `MGS/STAGE.DIR` holds `font.res`. Its header is `00 00 01 88` and a u32 big-endian offset to the shared glyph page: `0x902` on Integral, `0x8ff` on SLPM-86111. The header is not 4-aligned on SLPM-86111.
- Only 441 slots of that page are real. Slot 0 to 159 are hiragana and katakana, 160 to 168 are ヮワヰヱヲンヴヵヶ, 170 to 199 are marks and brackets, and kanji follow.
- Each `RADIO.DAT` call is followed by its own glyphs, 36 bytes each, up to the next call. Voice and demo clips (`VOX.DAT`, `DEMO.DAT`) carry theirs after the subtitle chunk.

## Text codes

Subtitle text is two-byte codes. The Europe disc is ASCII, with a few of the codes below.

| Code                      | Meaning                                                                                                                                    |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `80 nn`                   | ASCII nn. `80 7C` is a line break. `80 23 80 4E` (#N) is a line break too. `80 23 80 54 80 7B` (#T{) opens a term, closed by `}`           |
| `81 nn`, `C1 nn`          | hiragana, U+3040 + nn                                                                                                                      |
| `82 nn`, `C2 nn`          | katakana, U+30A0 + nn                                                                                                                      |
| `C0 nn`                   | ASCII nn                                                                                                                                   |
| `90 nn`, `B0 nn`, `D0 nn` | shared page slot 168 + nn: marks and brackets (B0 opens, D0 closes). `90 01` is a blank. D0 02 is 、, D0 03 is 。, D0 06 is ー, D0 17 is … |
| `90 nn` to `95 nn`        | shared page slot (lead - 0x90) * 255 + nn + 168                                                                                            |
| `96 nn` to `9B nn`        | the call's own glyph (lead - 0x96) * 255 + nn - 1. The stride is 255, not 256                                                              |

`RADIO.DAT` calls are a frequency (14000 to 14299), then a block of commands. Walk them in order; do not scan for `FF`. Command sizes: 1 and 3 to 8 are [code][length u16] and one byte, 2 is 7, 0x10, 0x31, 0x40 and 0x80 are 3, 0x11, 0x12, 0xFF and 0x00 are 1, 0x30 is 8 (a one-byte length + 1 after 0x10, 0x12 or 0x40). Command 1 is a subtitle line: speaker u16, face u16, flag u16, then text.

The text is not EUC-JP or Shift-JIS. EUC-JP is only the encoding of Konami's script source.

## How the names were checked

Each bitmap was rendered next to its character in a CJK font and every entry that font matching ranks worse than third was read by eye on contact sheets. The characters read correctly in context (大烏, 高飛の鳥). 14 kanji with md5 keys in the `mgs1-scripts` decoder and the `90 nn` codes it names agree with this table.

The first public bitmap list for this game came from the `mgs1-scripts` project (DoktorDeSparkle), which has no license. The names here were seeded from it, then checked as above. Only the 1679 glyphs the three discs use are included, of its 6877. The tools that do the checks are in the psx-music repository (`scripts/re/mgs`).

## Use

```ts
const {glyphs} = await Bun.file("mgs-glyphs.json").json();
const md5 = (g: Uint8Array) => new Bun.CryptoHasher("md5").update(g).digest("hex");
const ch = glyphs[md5(glyph36Bytes)]; // "烏"
```
