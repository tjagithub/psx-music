import {describe, expect, test} from "bun:test";
import {toSerialInfo} from "../src/library/serials";

describe("serial table entries", () => {
  test("title, releases and game merge into one entry", () => {
    const i = toSerialInfo(
      {name: "Metal Gear Solid", content_type: "Game"},
      {items: [{regions: ["Europe"], edition: "Original"}, {regions: ["Europe", "UK"]}]},
      {
        name: "Metal Gear Solid: Tactical Espionage Action",
        franchises: [{name: "Metal Gear"}],
        developers: [{name: "Konami Computer Entertainment Japan"}],
        publishers: [{name: "Konami"}],
      },
      "2026-11-30",
    );
    expect(i).toEqual({
      name: "Metal Gear Solid",
      type: "Game",
      game: "Metal Gear Solid: Tactical Espionage Action",
      franchise: "Metal Gear",
      developers: ["Konami Computer Entertainment Japan"],
      publishers: ["Konami"],
      regions: ["Europe", "UK"],
      edition: "Original",
      fetched: "2026-11-30",
    });
  });

  test("a demo with no game, and a serial the service does not know", () => {
    expect(
      toSerialInfo({name: "Euro Demo 38", content_type: "Demo"}, {items: []}, null, "d"),
    ).toEqual({
      name: "Euro Demo 38",
      type: "Demo",
      fetched: "d",
    });
    expect(toSerialInfo(null, null, null, "d")).toEqual({fetched: "d"});
  });
});
