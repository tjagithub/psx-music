// King's Field IV: songs and Sony HD/BD banks, by name in KF4.DAT (docs/kings-field-4.md).
import {ascii, u16, u32} from "@psx/disc/bytes";
import {parseHd} from "@psx/formats/sony-hd";
import {parseSq} from "@psx/formats/sony-sq";
import {vbFit} from "@psx/formats/vab";
import {type DiscFile, type Finder, fnv, found} from "../finder";
import type {Source} from "../sources";
import type {ScanCtx, ScanResult} from "../types";

const ROW = 0x40;
const NAME = 0x34;
const MAX_ROWS = 0x4000;
const MAX_FILE = 1 << 21;
const FAMILY = "hsyn";
const REVERBS = "snd/rev_para.dat";
/** The driver's volumes at their highest, over the SPU2's 0x3FFF (the doc has the steps). */
const GAIN = 0.958;

/** Whether a path is the game's archive, which the sh2 finder leaves to this one. */
export const isKf4 = (path: string): boolean => /(^|\/)KF4\.DAT(;1)?$/i.test(path);

interface Row {
  at: number;
  size: number;
}

/** The sound files of the archive by name, with offsets into it. */
export function kf4Files(d: Uint8Array): Map<string, Row> {
  const out = new Map<string, Row>();
  for (let p = ROW; p + ROW <= d.length; p += ROW) {
    let end = p;
    while (end < p + NAME && d[end]) end++;
    const name = ascii(d, p, end - p).toLowerCase();
    if (name.startsWith("snd/")) out.set(name, {at: u32(d, p + 0x3c), size: u32(d, p + NAME)});
  }
  return out;
}

/** The reverb the game sets for a song: a mode, and the depth of its return. */
export function kf4Reverb(d: Uint8Array, song: number): {type: number; depth: number} | undefined {
  const p = song * 16;
  return p + 16 > d.length ? undefined : {type: u32(d, p), depth: u16(d, p + 12)};
}

class Scan {
  private rows = new Map<string, Row>();
  private reverbs: Uint8Array = new Uint8Array();

  constructor(
    private readonly src: Source,
    private readonly ctx: ScanCtx,
    private readonly out: ScanResult,
    private readonly dat: DiscFile,
  ) {}

  private async read(name: string): Promise<Uint8Array | null> {
    const row = this.rows.get(name);
    if (!row || row.size > MAX_FILE || row.at + row.size > this.dat.size) return null;
    return (await this.src.read(this.dat.offset + row.at, row.size)).slice();
  }

  private place(name: string, entry: string, format: string) {
    const off = this.dat.offset + this.rows.get(name)!.at;
    const where = {...this.ctx.place(off), entry};
    return found(where, {format, family: FAMILY}, this.ctx.origin, off);
  }

  /** The bank and song of one name, such as snd/bgm000. */
  private async set(stem: string): Promise<void> {
    const [head, vb, sq] = await Promise.all(
      [".hd", ".bd", ".sq"].map((ext) => this.read(stem + ext)),
    );
    const hd = head && parseHd(head);
    if (!hd || !vb || vb.length < hd.bodySize) return;
    const entry = stem.replace("snd/", "");
    const {programs, vagOffsets, vagSizes} = hd;
    // Song 18 is how the game plays silence: song 15 with every program at volume 0.
    if (programs.every((p) => !p?.mvol)) return;
    const tag = (fnv(head) ^ fnv(vb)) >>> 0;
    this.out.banks.push({
      ...this.place(stem + ".hd", entry, "Sony HD/BD bank"),
      programs,
      vagOffsets,
      vagSizes,
      mvol: 127,
      vb,
      vbFrom: this.dat.path,
      fit: vbFit(vb, 0, hd),
      tag,
    });
    const seq = sq && parseSq(sq);
    const number = Number(/\d+$/.exec(entry)?.[0] ?? NaN);
    if (!seq || Number.isNaN(number)) return;
    const name = "Song " + number;
    this.out.seqs.push({
      ...this.place(stem + ".sq", entry, "Sony SQ"),
      seq: {...seq, gain: GAIN, reverb: kf4Reverb(this.reverbs, number)},
      tag,
      part: {set: name, name},
    });
  }

  async run(): Promise<void> {
    const first = await this.src.read(this.dat.offset, ROW);
    const count = first.length < ROW ? 0 : u32(first, 4);
    if (count > MAX_ROWS) return;
    this.rows = kf4Files(await this.src.read(this.dat.offset, (count + 1) * ROW));
    this.reverbs = (await this.read(REVERBS)) ?? this.reverbs;
    const stems = [...this.rows.keys()].filter((n) => n.endsWith(".hd")).map((n) => n.slice(0, -3));
    // optilint-disable-next-line await-in-loop -- the banks are listed in the archive's order
    for (const stem of stems) await this.set(stem);
  }
}

export const kf4: Finder = {
  name: "kf4",
  version: 1,
  sigs: [],
  start: (src, ctx, out) => ({
    hit: async () => {},
    async finish() {
      const dat = ctx.files?.().find((f) => isKf4(f.path));
      if (dat) await new Scan(src, ctx, out, dat).run();
    },
  }),
};
