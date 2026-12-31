// Square's AKAO: songs and sample sets in the sweep, then LZS-packed songs (FF7), then pairing.
import type {Finder} from "../finder";
import {scanPackedAkao} from "./akao-packed";
import {roomSets} from "./akao-rooms";
import {finishAkao, musicSongs, scanAkao} from "./akao-scan";

export const akao: Finder = {
  name: "akao",
  version: 2,
  sigs: ["AKAO"],
  start: (src, ctx, out) => ({
    hit: (off) => scanAkao(src, off, ctx, out),
    async finish() {
      await scanPackedAkao(src, ctx, out);
      const m = musicSongs(out);
      const files = ctx.files?.() ?? [];
      finishAkao(out, m && (await roomSets(src, files, m.shared, m.sets, m.songs)));
    },
  }),
};
