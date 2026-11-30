// Square's AKAO: songs and sample sets in the sweep, then LZS-packed songs (FF7), then pairing.
import type {Finder} from "../finder";
import {scanPackedAkao} from "./akao-packed";
import {finishAkao, scanAkao} from "./akao-scan";

export const akao: Finder = {
  name: "akao",
  sigs: ["AKAO"],
  start: (src, ctx, out) => ({
    hit: (off) => scanAkao(src, off, ctx, out),
    async finish() {
      await scanPackedAkao(src, ctx, out);
      finishAkao(out);
    },
  }),
};
