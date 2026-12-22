import {expect, test} from "bun:test";
import {glyphKey} from "@psx/formats/mgs-font";
import {radioTexts} from "@psx/formats/mgs-radiotext";

const glyph = new Uint8Array(36).fill(1);

/** One call: subtitle line "ス" + glyph 96 01, then its glyph block. */
function radio(): Uint8Array {
  const text = [0x82, 0x19, 0x96, 0x01, 0];
  const cmd = [0xff, 1, 0, 2 + 6 + text.length, 0x65, 0x88, 0, 0, 0, 0, ...text];
  const call = [0x36, 0xb7, 0, 0, 0, 0, 0, 0, 0x80, 0, 3 + cmd.length, ...cmd, 0];
  return new Uint8Array([...call, ...glyph, ...Array(40).fill(0)]);
}

test("text-only call lines read kanji from the glyph block after the call", () => {
  const names = new Map([[glyphKey(glyph, 0), "漢"]]);
  const [c] = radioTexts(radio(), {names});
  expect(c.freq).toBe(14007);
  expect(c.voiced).toBe(false);
  expect(c.lines).toEqual([{speaker: 0x6588, text: "ス漢"}]);
});
