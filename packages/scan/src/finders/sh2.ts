// Silent Hill 2: HD/BD banks, each followed by the SdDt block of its songs (docs/konami-sh2.md).
import {hdSizes, parseHd} from "@psx/formats/sony-hd";
import {parseSdDt, sddtSize} from "@psx/formats/sddt";
import {vbFit} from "@psx/formats/vab";
import {type Finder, fnv, found} from "../finder";
import type {Source} from "../sources";
import type {FoundBank, ScanCtx, ScanResult} from "../types";
import {isKf4} from "./kf4";
import {gameVolume} from "./konami";

const BANK = {format: "Sony HD/BD bank", family: "kdt"};
const SONG = {format: "Konami KDT1 (PS2)", family: "kdt"};
const MAX_HEADER = 1 << 20;
const MAX_BODY = 1 << 21;
/** Ids from here on are music; the lower ones play a stage's effects, some for an hour. */
const MUSIC = 50000;

interface Known {
  bank: FoundBank;
  core: 0 | 1;
}

class Scan {
  /** The bank before the next block of songs. */
  private last: Known | null = null;
  private readonly banks = new Map<number, Known>();
  private readonly songs = new Set<string>();

  constructor(
    private readonly src: Source,
    private readonly ctx: ScanCtx,
    private readonly out: ScanResult,
  ) {}

  /**
   * Each chunk of a header has the signature too, so most hits are not banks. Copies are listed
   * once.
   */
  async bank(off: number): Promise<void> {
    if (isKf4(this.ctx.place(off).file)) return;
    const size = hdSizes(await this.src.read(off, 0x40));
    if (!size || size.header > MAX_HEADER || size.body > MAX_BODY) return;
    this.last = null;
    const d = await this.src.read(off, size.header + size.body);
    const hd = parseHd(d);
    if (!hd) return;
    const tag = fnv(d);
    const known = this.banks.get(tag);
    if (known) {
      this.last = known;
      return;
    }
    const vb = d.slice(size.header);
    const where = this.ctx.place(off);
    const {programs, vagOffsets, vagSizes} = hd;
    const bank: FoundBank = {
      ...found(where, BANK, this.ctx.origin, off),
      programs,
      vagOffsets,
      vagSizes,
      mvol: 127,
      vb,
      vbFrom: where.file,
      fit: vbFit(vb, 0, hd),
      tag,
    };
    this.last = {bank, core: hd.core};
    this.banks.set(tag, this.last);
    this.out.banks.push(bank);
  }

  async block(off: number): Promise<void> {
    const known = this.last;
    this.last = null;
    const size = sddtSize(await this.src.read(off, 16));
    if (!known || !size || size > MAX_BODY) return;
    const d = await this.src.read(off, size);
    const {bank, core} = known;
    const {songs, keys} = parseSdDt(d, core);
    if (keys.size > 0) bank.keys ??= keys;
    for (const {id, from, to, seq} of songs) {
      // many stages have the same effects
      const key = id + ":" + fnv(d.subarray(from, to));
      if (this.songs.has(key)) continue;
      this.songs.add(key);
      const name = (id < MUSIC ? "Effect " : "Song ") + id;
      this.out.seqs.push({
        ...found(this.ctx.place(off + from), SONG, this.ctx.origin, off + from),
        seq: gameVolume(seq),
        tag: bank.tag,
        part: {set: id < MUSIC ? "Effects and ambience" : name, name},
      });
    }
  }
}

export const sh2: Finder = {
  name: "sh2",
  version: 1,
  sigs: ["IECS", "SdDt"],
  start(src, ctx, out) {
    const scan = new Scan(src, ctx, out);
    return {hit: (off, sig) => (sig === "SdDt" ? scan.block(off) : scan.bank(off))};
  },
};
