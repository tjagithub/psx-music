// Names behind the script hashes: GCL words from the Document disc, and the codec cast in Japanese.
// usage: bun names.ts [WORD...]. Extra words are hashed as EUC-JP and compared with the unknown names.
import {spawnSync} from "node:child_process";

const euc = (s: string) =>
  spawnSync("iconv", ["-f", "UTF-8", "-t", "EUC-JP"], {input: s}).stdout as Uint8Array;
export const nameHash = (b: Uint8Array): number => {
  let h = 0;
  for (const c of b) h = (((h << 5) | (h >>> 19)) + c) & 0xffffff;
  return h;
};
const WANT: Record<number, string> = {
  0x6592a7: "chara",
  0x3bd490: "trap",
  0x3822c7: "mesg",
  0x01e658: "play a VOX.DAT clip",
  0x3b91eb: "talk",
  0x9b1527: "Raiden",
  0x28dce6: "Snake",
  0x73aded: "Snake (2)",
  0x4ab569: "Otacon",
  0x64b3f4: "Colonel",
  0x2386b3: "Rose",
  0x61ad7e: "Pliskin",
  0x1aef2a: "Stillman",
  0x55357e: "Emma",
  0xf642a0: "Mr. X (1)",
  0xc7dce3: "Mr. X (2)",
  0x9b68ae: "Ames",
  0xd69020: "President",
  0x9b9f27: "Mei Ling",
  0x1b9868: "SEAL radio (1)",
  0xe65abf: "SEAL radio (2)",
  0x099515: "codec command, unknown",
  0xf2eedc: "sound call, unknown",
};
const WORDS = `chara trap mesg vox talk 雷電 ライデン スネーク ソリッド・スネーク ソリッドスネーク オタコン 大佐 キャンベル
ローズ ローズマリー プリスキン スティルマン ピーター エマ オルガ ミスターＸ エイムズ 大統領 ジョンソン メイリン メイ・リン
ＳＥＡＬ ＳＥＡＬｓ ＳＥＡＬＳ SEAL SEALS シールズ シール 隊員 隊長 無線 海兵 兵士 ＳＥＡＬ隊員 シールズ隊員 アルファ ブラボー`;
const found = new Map<number, string>();
for (const w of [...WORDS.split(/\s+/), ...process.argv.slice(2)]) {
  const h = nameHash(euc(w));
  if (WANT[h]) found.set(h, w);
}
for (const [h, use] of Object.entries(WANT))
  console.log(Number(h).toString(16).padStart(6, "0"), use, "=", found.get(Number(h)) ?? "?");
