import {describe, expect, test} from "bun:test";
import {glyphKey, kanjiReader} from "@psx/formats/mgs-font";
import {clipSeconds, parseClipHead, parseRadio, savedIn, subtitleText} from "@psx/formats/mgs";
import {decodeMgs} from "../src/scan/mgs-decode";

const le = (d: number[], v: number, n = 4) => {
  for (let i = 0; i < n; i++) d.push((v >>> (8 * i)) & 0xff);
};
const be = (d: number[], v: number, n: number) => {
  for (let i = n - 1; i >= 0; i--) d.push((v >>> (8 * i)) & 0xff);
};
const bytes = (s: string) => [...s].map((c) => c.charCodeAt(0));
const chunk = (type: number, body: number[]) => {
  const d = [type];
  le(d, body.length + 4, 3);
  return [...d, ...body];
};

const voice = (at: number) => {
  const d = [0xff, 2, 0, 12];
  be(d, at, 4);
  return [...d, 0x80, 0, 0, 0];
};

/** A subtitle entry: [next][start][duration][0], text, NUL, padded to 4 bytes. */
function entry(text: number[], last: boolean): number[] {
  const body = [...text, 0];
  while ((body.length + 16) % 4) body.push(0);
  const d: number[] = [];
  le(d, last ? 0 : body.length + 16);
  le(d, 1);
  le(d, 30);
  le(d, 0);
  return [...d, ...body];
}

function clip(): Uint8Array {
  const head: number[] = [];
  be(head, 2 * 16, 4); // two ADPCM blocks
  head.push(0x3f, 0xff);
  be(head, 0x800, 2); // 22050 Hz
  head.push(1, 1, ...Array(6).fill(0));
  const lip = [0, 0, 0, 0, 0xff, 0xff, 0xff, 0x7f, 0x10, 0, 12, 0, 0, 0, 0, 0];
  const subs = [
    ...entry([...bytes("Be careful,"), 0x0d, ...bytes("Snake.")], false),
    ...entry([...bytes("That air lock"), 0x80, 0x7c, ...bytes("is set.")], true),
  ];
  const d = [
    ...chunk(0x10, [1, 0, 0, 0]),
    ...chunk(2, head),
    ...chunk(3, [...lip.slice(0, 12), ...subs]),
    ...chunk(1, Array(32).fill(0)),
    ...chunk(0xf0, []),
  ];
  return new Uint8Array([...d, ...Array(2048 - d.length).fill(0)]);
}

describe("Metal Gear Solid voice clips", () => {
  test("clip header and subtitles", () => {
    const h = parseClipHead(clip())!;
    expect(h).toMatchObject({audioBytes: 32, rate: 22050, channels: 1});
    expect(h.lines).toEqual(["Be careful, Snake.", "That air lock is set."]);
    expect(clipSeconds(h)).toBeCloseTo(56 / 22050);
    expect(parseClipHead(new Uint8Array(2048))).toBeNull();
  });

  test("RADIO.DAT calls list their voice clips in order, once each", () => {
    const body = [
      0xff,
      3,
      0,
      8,
      0x95,
      0xf2,
      0x39,
      0xc3,
      0,
      ...voice(81219),
      ...voice(7),
      ...voice(81219),
    ];
    const call = [0x36, 0xbf, 0x5e, 0, 3, 0x13, 0, 0, 0x80];
    be(call, body.length, 2);
    const d = new Uint8Array([9, 9, 9, ...call, ...body, 0, 0]);
    expect(parseRadio(d)).toEqual([{freq: 14015, clips: [81219, 7], intro: []}]);
  });

  test("the first-call block's clips before the contact is saved are the intro", () => {
    const save = [0xff, 4, 0, 12, 0x37, 0x64, ...bytes("MASTER"), 0];
    const ifBlock = [0x30, 0x0b, 0, 0, ...voice(500), ...save, ...voice(600)];
    const body = [0xff, 0x10, 0, ifBlock.length + 2, ...ifBlock, ...voice(700)];
    const call = [0x37, 0x64, 0, 0, 1, 0, 0, 0, 0x80];
    be(call, body.length, 2);
    const d = new Uint8Array([...call, ...body]);
    expect(parseRadio(d)).toEqual([{freq: 14180, clips: [500, 600, 700], intro: [500]}]);
    expect(savedIn(d, 0, d.length)).toEqual([{at: 31, freq: 14180, name: "MASTER"}]);
  });

  test("kana decode; kanji font slots show as 〓", () => {
    const t = [
      0x82, 0x19, 0x82, 0x2d, 0xd0, 6, 0x82, 0x0f, 0xc0, 0x21, 0x0d, 0x90, 0x26, 0xd0, 2, 0x81,
      0x2b,
    ];
    expect(subtitleText(new Uint8Array([...t, 0]), 0, t.length + 1)).toBe("スネーク! 〓、に");
  });

  test("kanji read from the shared page and the clip's own glyphs, by bitmap", () => {
    const glyph = (v: number) => new Uint8Array(36).fill(v);
    const shared = new Uint8Array(36 * 500);
    shared.set(glyph(7), 36 * (168 + 40));
    shared.set(glyph(9), 36 * (168 + 255 + 2));
    const names = new Map([
      [glyphKey(glyph(7), 0), "核"],
      [glyphKey(glyph(8), 0), "廃"],
      [glyphKey(glyph(9), 0), "雪"],
    ]);
    const read = kanjiReader({names, shared}, new Uint8Array([...glyph(1), ...glyph(8)]));
    const t = [0x90, 40, 0x9c, 2, 0x91, 2, 0x9c, 1, 0xc0, 0x41];
    expect(subtitleText(new Uint8Array([...t, 0]), 0, t.length + 1, read)).toBe("核廃雪〓A");
  });

  test("90, B0 and D0 nn are marks from the shared page's slot 168 + nn, with no font", () => {
    const t = [0xb0, 0x0b, 0x90, 0x1b, 0xd0, 0x0c, 0x90, 1, 0xd0, 0x17];
    expect(subtitleText(new Uint8Array([...t, 0]), 0, t.length + 1)).toBe("「○」 …");
  });

  test("stereo chunks decode as left half then right half", () => {
    const block = (v: number) => [0x0c, 0, ...Array(14).fill(v * 0x11)];
    const pcm = new Int16Array(decodeMgs(2, [new Uint8Array([...block(1), ...block(2)])]).buffer);
    expect(pcm.length).toBe(56);
    expect([pcm[0], pcm[1], pcm[54], pcm[55]]).toEqual([1, 2, 1, 2]);
    const mono = new Int16Array(decodeMgs(1, [new Uint8Array(block(3))]).buffer);
    expect([mono.length, mono[0], mono[1]]).toEqual([56, 3, 3]);
  });

  test("the 0x77 end marker block is not played", () => {
    const end = [0, 2, ...Array(14).fill(0x77)];
    const pcm = new Int16Array(
      decodeMgs(1, [new Uint8Array([...Array(16).fill(0), ...end])]).buffer,
    );
    expect(pcm.length).toBe(56);
    expect(Math.max(...pcm.map(Math.abs))).toBe(0);
  });
});
