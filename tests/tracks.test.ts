import {describe, expect, test} from "bun:test";
import type {TrackEntry} from "../src/library/library";
import {scanSummary} from "../src/library/summary";
import {factsOf, hasLines, tallyTracks} from "../src/library/tracks";

const cue = {at: 0, dur: 1, text: "Snake?"};
const track = (t: Partial<TrackEntry>) => t as TrackEntry;

describe("tracks", () => {
  test("a summary names each kind of track by its own noun", () => {
    const tracks = [{}, {noun: "voice clip"}, {}, {noun: "song of a new game"}].map(track);
    expect([...tallyTracks(tracks)]).toEqual([
      ["CD track", 2],
      ["voice clip", 1],
      ["song of a new game", 1],
    ]);
    const none = {songs: [], banks: [], vags: []};
    expect(scanSummary({...none, tracks})).toBe(
      "0 songs, 0 banks, 0 samples, 2 CD tracks, 1 voice clip, 1 song of a new game",
    );
    expect(scanSummary({...none, tracks: []})).toBe("No SEQ/VAB data found");
  });

  test("a track has lines when any of its subtitle tracks does", () => {
    const has = [
      null,
      {},
      {cues: []},
      {langs: {French: []}},
      {cues: [cue]},
      {cuesAlt: [cue]},
      {langs: {French: [cue]}},
    ].map((t) => hasLines(t));
    expect(has).toEqual([false, false, false, false, true, true, true]);
  });

  test("a stream's own facts win over the text for CD audio", () => {
    expect(factsOf(track({chd: true}))).toEqual(["CD audio", "44.1 kHz 16-bit stereo", "from CHD"]);
    expect(factsOf(track({facts: ["a", "b"]}))).toEqual(["a", "b"]);
  });
});
