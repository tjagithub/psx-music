import {expect, test} from "bun:test";
import {md5Short} from "@psx/formats/md5";
import {glyphNames} from "@psx/scan/mgs-glyphs";

test("md5Short agrees with Bun's MD5 at every length it takes", () => {
  for (let n = 0; n <= 55; n++) {
    const data = Uint8Array.from({length: n}, (_, i) => (i * 73 + n * 151) & 255);
    expect(md5Short(data)).toBe(new Bun.CryptoHasher("md5").update(data).digest("hex"));
  }
  expect(() => md5Short(new Uint8Array(56))).toThrow(RangeError);
});

test("a glyph the table does not have stays unnamed", () => {
  expect(glyphNames.get("01".repeat(36))).toBeUndefined();
});
