import {expect, test} from "bun:test";
import {plainText, subtitleText, termParts} from "@psx/formats/mgs";

/** ASCII as 80 nn pairs; "、" as D0 02. */
const enc = (s: string) =>
  [...s].flatMap((c) => (c === "、" ? [0xd0, 2] : [0x80, c.charCodeAt(0)]));
const t = (s: string) => {
  const d = new Uint8Array([...enc(s), 0]);
  return subtitleText(d, 0, d.length);
};

test("the text keeps a term {word、reading} as written", () => {
  expect(t("A{B、C}D")).toBe("A{B、C}D");
});

test("termParts splits a word and its reading; a plain term or stray brace is text", () => {
  expect(termParts("A{B、C}D")).toEqual(["A", {base: "B", reading: "C"}, "D"]);
  expect(termParts("{x} a }")).toEqual(["x", " a "]);
});

test("plainText shows word（reading）", () => {
  expect(plainText("A{B、C}D {x}")).toBe("AB（C）D x");
});
