import {expect, test} from "bun:test";
import {manualInstall} from "../src/ui/install";

const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ";
const SAFARI = MAC + "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/";
test.each([
  ["Safari 17", SAFARI + "17.0 Safari/605.1.15", 0, "dock"],
  ["Safari 16, before Add to Dock", SAFARI + "16.6 Safari/605.1.15", 0, undefined],
  ["an iPad, which says Macintosh", SAFARI + "17.0 Safari/605.1.15", 5, "home"],
  [
    "Chrome",
    MAC + "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
    0,
    undefined,
  ],
  ["Firefox", MAC + "Gecko/20100101 Firefox/143.0", 0, undefined],
  [
    "Safari on an iPhone",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Safari/604.1",
    5,
    "home",
  ],
])("how to install by hand: %s", (_, ua, touch, want) => {
  expect(manualInstall(ua, touch)).toBe(want as ReturnType<typeof manualInstall>);
});
