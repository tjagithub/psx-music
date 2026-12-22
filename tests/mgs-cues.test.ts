import {expect, test} from "bun:test";
import {parseClipHead} from "@psx/formats/mgs";

const le = (n: number, k = 4) => Array.from({length: k}, (_, i) => (n >>> (8 * i)) & 255);

/** A clip head: marker, audio head, and one subtitle chunk of one line starting at 60 ticks. */
function clip(): Uint8Array {
  const text = [0x82, 0x19, 0x82, 0x2d, 0];
  const entry = [...le(0), ...le(60), ...le(45), ...le(0), ...text];
  const entryPadded = [...entry, ...Array(-entry.length & 3).fill(0)];
  const body = [
    ...le(0),
    ...le(99),
    ...le(0x10, 2),
    ...le(0x14, 2),
    ...le(0x14),
    ...le(0),
    ...entryPadded,
  ];
  const chunk = (type: number) => [type, ...le(body.length + 4, 3), ...body];
  const marker = [0x10, 8, 0, 0, 0, 0, 0, 0];
  const audio = [2, 0x14, 0, 0, 0, 0, 8, 0, 0, 0, 0x10, 0, 1, 0, 0, 0, 0, 0, 0, 0];
  return new Uint8Array([...marker, ...audio, ...chunk(3), ...chunk(6), ...Array(64).fill(0)]);
}

test("subtitle cues carry their start and length in seconds (rate / 896 ticks a second)", () => {
  const head = parseClipHead(clip())!;
  expect(head.lines).toEqual(["スネ"]);
  expect(head.cues[0].at).toBeCloseTo((60 * 896) / 44100);
  expect(head.cues[0].dur).toBeCloseTo((45 * 896) / 44100);
  expect(head.alt.map((c) => c.text)).toEqual(["スネ"]);
});
