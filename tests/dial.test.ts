import {expect, test} from "bun:test";
import {dialDrag, dialKey} from "../src/ui/dial";

test("keys step the dial and stop at its ends", () => {
  expect(dialKey(18, "ArrowUp")).toBe(19);
  expect(dialKey(18, "PageDown")).toBe(8);
  expect(dialKey(95, "PageUp")).toBe(100);
  expect(dialKey(18, "Home")).toBe(0);
  expect(dialKey(18, "ArrowRight")).toBeUndefined();
});

test("dragging up raises the value from where the drag began", () => {
  expect(dialDrag(18, -15)).toBe(28);
  expect(dialDrag(18, 0)).toBe(18);
  expect(dialDrag(18, 500)).toBe(0);
  expect(dialDrag(18, -500)).toBe(100);
});

test("a dial can go past 100%", () => {
  expect(dialKey(100, "ArrowUp", 200)).toBe(101);
  expect(dialKey(100, "End", 200)).toBe(200);
  expect(dialDrag(100, -500, 200)).toBe(200);
});
