// The music packs of a Metal Gear Solid 2 STAGE.DAT stage: a wave bank, a shared bank, effects and
// songs each. A stage can hold several, one after another (docs/konami-mgs2.md).
import {u32} from "@psx/disc/bytes";
import type {MgsWaves} from "@psx/formats/mgs-sound";
import {parseMgs2Sw} from "@psx/formats/mgs2-bank";
import {type Mgs2Songs, parseMgs2Songs} from "@psx/formats/mgs2-song";
import {
  mgs2ListSize,
  mgs2SoundSize,
  type Mgs2Stage,
  parseMgs2Stages,
  ROOT_HEAD,
} from "@psx/formats/mgs2-stage";
import {fnv} from "./finder";
import type {Source} from "./sources";

const SECTOR = 2048;
/** Enough for the largest file table and song block seen (65536 and 86016 bytes). */
const TABLE = 65536;
const SONGS = 131072;
/** Bytes at a bank's start that tell it from others: its instrument table and first samples. */
const BANK_HEAD = 8192;

export interface Mgs2Bank {
  key: number;
  offset: number;
  waves: MgsWaves;
}
export interface Mgs2Pack {
  bank: Mgs2Bank;
  /** Where the songs start. */
  offset: number;
  songs: Mgs2Songs["songs"];
}
export interface StagePacks {
  name: string;
  packs: Mgs2Pack[];
}

/** Reads packs, each distinct bank and song block once. */
class PackReader {
  private readonly banks = new Map<number, Mgs2Bank | null>();
  private readonly songs = new Map<number, Mgs2Songs | null>();

  constructor(private readonly src: Source) {}

  private async bank(offset: number, size: number): Promise<Mgs2Bank | null> {
    const key = (fnv(await this.src.read(offset, Math.min(size, BANK_HEAD))) ^ size) >>> 0;
    const known = this.banks.get(key);
    if (known !== undefined) return known;
    const waves = parseMgs2Sw(await this.src.read(offset, size));
    const bank = waves && {key, offset, waves};
    this.banks.set(key, bank);
    return bank;
  }

  /** The pack at `offset`, and the bytes it takes; null if the header makes no sense. */
  async read(offset: number, room: number): Promise<{pack: Mgs2Pack; size: number} | null> {
    // pairs of [start sector, file number]: bank, shared bank, effects, songs
    const head = await this.src.read(offset, SECTOR);
    const [own, shared, effects, songsAt] = [0, 8, 16, 24].map((p) => u32(head, p) * SECTOR);
    const ordered = own === SECTOR && own < shared && shared <= effects && effects < songsAt;
    if (!ordered || songsAt >= room) return null;
    const data = await this.src.read(offset + songsAt, Math.min(SONGS, room - songsAt));
    const bank = await this.bank(offset + own, shared - own);
    const key = fnv(data);
    const songs = this.songs.get(key) ?? parseMgs2Songs(data);
    this.songs.set(key, songs);
    if (!bank || !songs) return null;
    const size = Math.ceil((songsAt + songs.size) / SECTOR) * SECTOR;
    return {pack: {bank, offset: offset + songsAt, songs: songs.songs}, size};
  }
}

/** The stages of the STAGE.DAT at `base` that have music; none if the file is something else. */
export async function mgs2Packs(src: Source, base: number, size: number): Promise<StagePacks[]> {
  const listSize = mgs2ListSize(await src.read(base, ROOT_HEAD));
  if (!listSize || listSize > size) return [];
  const list = await src.read(base, listSize);
  const reader = new PackReader(src);
  const out: StagePacks[] = [];
  for (const stage of parseMgs2Stages(list, size)) {
    // optilint-disable-next-line await-in-loop -- stages are read in disc order
    const packs = await stagePacks(src, base, stage, list, reader);
    if (packs.length > 0) out.push({name: stage.name, packs});
  }
  return out;
}

async function stagePacks(
  src: Source,
  base: number,
  stage: Mgs2Stage,
  list: Uint8Array,
  reader: PackReader,
): Promise<Mgs2Pack[]> {
  const table = await src.read(base + stage.offset, Math.min(stage.size, TABLE));
  const music = mgs2SoundSize(stage.name, table, list);
  if (!music || music > stage.size) return [];
  const packs: Mgs2Pack[] = [];
  const end = base + stage.offset + stage.size;
  for (let at = end - music; at < end;) {
    // optilint-disable-next-line await-in-loop -- a pack's size gives the place of the next
    const got = await reader.read(at, end - at);
    if (!got) break;
    packs.push(got.pack);
    at += got.size;
  }
  return packs;
}
