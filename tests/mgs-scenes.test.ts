import {expect, test} from "bun:test";
import {sceneOf, scenesFor} from "@psx/scan/mgs-scenes";

const SERIALS = ["SLES-01370", "SLPM-86111", "SLPM-86247"];

test("each known disc has scenes with sorted, non-empty ranges", () => {
  for (const serial of SERIALS) {
    const scenes = scenesFor(serial);
    expect(scenes.length).toBeGreaterThan(5);
    for (const s of scenes)
      for (const [a, b] of [...(s.clips ?? []), ...(s.spans ?? [])]) expect(a).toBeLessThan(b);
  }
});

test("an unknown disc has no scenes", () => {
  expect(scenesFor("SLUS-00594")).toEqual([]);
  expect(scenesFor()).toEqual([]);
});

test("clips match exactly and spans hold whole clips", () => {
  const eu = scenesFor("SLES-01370");
  expect(sceneOf(eu, 94744, 94879)).toBe("Konami Logo");
  expect(sceneOf(eu, 94744, 94880)).toBeUndefined();
  expect(sceneOf(eu, 93544, 93645)).toBe("Game over");
  expect(sceneOf(eu, 94720, 94730)).toBeUndefined();
});

test("a scene's ranges never fall in another disc's scene", () => {
  const eu = scenesFor("SLES-01370");
  expect(sceneOf(eu, 98075, 98210)).toBeUndefined();
});
