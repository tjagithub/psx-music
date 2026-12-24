import {expect, test} from "bun:test";
import {lzmaDecode} from "@psx/disc/lzma";

// Good streams are covered by the checksums in chd.test.ts.
test("a damaged LZMA stream is refused, and the next one still decodes", async () => {
  await expect(lzmaDecode(new Uint8Array(64).fill(0xff), new Uint8Array(100))).rejects.toThrow(
    "lzma: distance before the start",
  );
  const zeros = new Uint8Array(100_000).fill(1);
  await lzmaDecode(new Uint8Array(64), zeros);
  expect(zeros.every((b) => b === 0)).toBe(true);
});
