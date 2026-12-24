import {expect, test} from "bun:test";
import {indexEcm, readEcm} from "@psx/scan/ecm";
import {openDisc} from "@psx/scan/sources";

// Literal 20 bytes, then one Mode 1 record (address 00 02 00 + 2048 data), then the end mark.
function build(): Uint8Array {
  const out: number[] = [...new TextEncoder().encode("ECM"), 0];
  out.push(19 << 2, ...Array.from({length: 20}, (_, i) => i));
  out.push(1, 0, 2, 0);
  out.push(
    ...Array.from({length: 2048}, (_, i) => i & 255),
    0xfc,
    0xff,
    0xff,
    0xff,
    0x3f,
    0,
    0,
    0,
    0,
  );
  return Uint8Array.from(out);
}

test("ecm: literals pass through and Mode 1 sectors regain sync, mode and parity", async () => {
  const disc = (await openDisc(new Blob([build()] as BlobPart[])))!;
  expect(disc.format).toBe("ecm");
  const raw = await disc.raw!(0, 1);
  expect([...raw.subarray(0, 4)]).toEqual([0, 1, 2, 3]);
  const s = raw.subarray(20);
  expect([...s.subarray(0, 12)]).toEqual([0, ...Array(10).fill(255), 0]);
  expect([...s.subarray(12, 16)]).toEqual([0, 2, 0, 1]);
  expect(s[16 + 5]).toBe(5);
  expect(s.subarray(0x81c, 0x81c + 172).some((x) => x !== 0)).toBe(true);
});

test("ecm: a short read takes only its own bytes from the file, not the whole record", async () => {
  const d = build();
  const taken: number[] = [];
  const b = {
    size: d.length,
    slice(from: number, to: number) {
      taken.push(to - from);
      return new Blob([d.slice(from, to)]);
    },
  } as unknown as Blob;
  const ix = await indexEcm(b);
  taken.length = 0;
  expect([...(await readEcm(b, ix, 3, 2))]).toEqual([3, 4]);
  expect([...(await readEcm(b, ix, 18, 4))]).toEqual([18, 19, 0, 255]);
  // two literals, the next record's head, and its sector
  expect(taken).toEqual([2, 2 + 1 + 2051]);
});
