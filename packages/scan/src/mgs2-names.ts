// Names for Metal Gear Solid 2 music: a stage's own songs, and the alert sets that stages share
// (docs/konami-mgs2.md).
import {MGS2_PATTERNS} from "@psx/formats/mgs2-song";
import {NOTE_ON, PROGRAM, type Sequence} from "@psx/formats/seq";

type Songs = (Sequence | null)[];

const ALERT = MGS2_PATTERNS.length;
/** A00a and w04c are on the Tanker, a12a and w61a on the Plant. */
const PLACE = /^t?[aw](\d)\d[a-z]$/;

/** The first digit of a stage of the story; undefined for the others. */
export const storyDigit = (stage: string): string | undefined => PLACE.exec(stage)?.[1];

const notesOf = (s: Sequence | null): string =>
  JSON.stringify(s?.events.filter((e) => e.kind === NOTE_ON).map((e) => [e.a, e.b]) ?? null);
const sameNotes = (a: Sequence | null, b: Sequence | null): boolean => notesOf(a) === notesOf(b);

/** The parts of the game, in the order they are listed. */
export const PARTS = ["Title", "Tanker", "Plant", "VR Missions", "Snake Tales", "Other"] as const;
export type Part = (typeof PARTS)[number];

/** Stages by their names; the menus `mselect` and `tales` list the last two parts' stages. */
const PART_OF: [RegExp, Part][] = [
  [/^(n_title|m_title|m_menu)$/, "Title"],
  [/^w0\d[a-z]$/, "Tanker"],
  [/^w\d\d[a-z]$/, "Plant"],
  [/^(a|vs|wp|sp|st|tr)\d\d[a-z]$/, "VR Missions"],
  [/^(tales|t(a|vs|wp|sp)\d\d[a-z])$/, "Snake Tales"],
];

/** The part of the game a stage is in; "w01a (2)" is a second pack of `w01a`. */
export const partOf = (stage: string): Part =>
  PART_OF.find(([name]) => name.test(stage.replace(/ \(\d+\)$/, "")))?.[1] ?? "Other";

/** The songs before the stage's own, when a pack starts with an alert set; else none. */
export const alertSongs = (songs: Songs): Songs =>
  songs.length > ALERT && songs.slice(0, ALERT).every(Boolean) ? songs.slice(0, ALERT) : [];

/** Late Arsenal Gear's set has the same notes for Detect and Alert, so the names do not fit it. */
const hasPatterns = (alert: Songs): boolean => alert.length > 0 && !sameNotes(alert[0], alert[1]);

/** The most instruments a soundscape has in _Substance_; every stage's music there has more. */
const FEW = 12;

/** A song's notes, each with its time. */
const timed = (s: Sequence): string[] => {
  let at = 0;
  return s.events.flatMap((e) => {
    at += e.delta;
    return e.kind === NOTE_ON ? [[at, e.a, e.b].join()] : [];
  });
};

/** Wind, rain and the like: few instruments, and not the set's last song with more on top. */
function isAmbience(s: Sequence, last: Sequence | null | undefined): boolean {
  const used = new Set(s.events.filter((e) => e.kind === PROGRAM).map((e) => e.a));
  if (used.size > FEW) return false;
  const notes = new Set(timed(s));
  return !last || !timed(last).every((n) => notes.has(n));
}

/** Names of a pack's songs: patterns, the stage's own song, ambience, and numbers for the others. */
export function songNames(songs: Songs, stage = ""): string[] {
  const alert = alertSongs(songs);
  const patterns = hasPatterns(alert);
  const ambient = songs.map(
    (s, i) => i >= ALERT && s && !songTitle([{stage, slot: i + 1}]) && isAmbience(s, alert.at(-1)),
  );
  const isRepeat = (s: Sequence | null) => sameNotes(s, alert.at(-1) ?? null);
  const counted = (name: string, n: number) => (n > 1 ? name + " " + n : name);
  let sounds = 0;
  let music = 0;
  return songs.map((s, i) => {
    if (i < alert.length && patterns) return MGS2_PATTERNS[i];
    if (ambient[i]) return counted("Ambience", ++sounds);
    const numbered = songs.length <= ALERT || s === null || i < alert.length || isRepeat(s);
    return numbered ? "Song " + (i + 1) : counted("Stage music", ++music);
  });
}

/**
 * Soundtrack titles and the songs (stage and slot) they fit, all named by ear
 * (docs/konami-mgs2.md).
 */
const TITLES: Record<string, string[]> = {
  "Introduction ~Sons of Liberty Main Titles~": ["n_title 1", "m_menu 1"],
  "VR Hints 1": ["n_title 2", "m_menu 2"],
  "VR Hints 2": ["n_title 3", "m_menu 3"],
  "VR Hints 3": ["n_title 4", "m_menu 4"],
  "Tanker Alert": ["Tanker alert 1"],
  "Tanker Incident ~Alert~": ["Tanker alert 2"],
  "Tanker Incident ~Evasion~": ["Tanker alert 3"],
  "Tanker Incident ~Caution~": ["Tanker alert 4"],
  "Confronting Olga": ["w00b 1"],
  "Crew's Quarters": ["w01a 5", "w01f 5"],
  Starboard: ["w01b 5", "w01c 5", "w01d 5"],
  "Dead Crew": ["w01e 5"],
  "Engine Room": ["w02a 5"],
  Maintenance: ["w03a 5", "w03b 5"],
  "Big Shell Alert": ["Plant alert 1"],
  "Battle On The Big Shell ~Alert~": ["Plant alert 2"],
  "Battle On The Big Shell ~Evasion~": ["Plant alert 3"],
  "Battle On The Big Shell ~Caution~": ["Plant alert 4"],
  "Sediment Pool": ["w11a 5", "w31b (2) 5", "w31f 5"],
  "Countdown to Disaster": ["w11b 5", "w20a (2) 5"],
  'Yell "Dead Cell"': ["w11c 1", "w31c 1"],
  'Yell "Dead Cell" ~Harrier~': ["w25a 1"],
  Infiltration: ["w12b 5"],
  "Power Room": ["w16a 5", "w16b 5", "w31a 5"],
  "Arms Depot": ["w22a 5", "w24d 5"],
  Hostages: ["w24c 5"],
  "Twilight Sniping": ["w32a 5"],
  "Arsenal's Guts": ["w43a 5"],
  "Arsenal's Guts ~Alert~": ["Arsenal Gear alert 1"],
  "Arsenal's Guts ~Evasion~": ["Arsenal Gear alert 3"],
  "Arsenal's Guts ~Caution~": ["Arsenal Gear alert 4"],
  "Metal Gear RAY": ["w44a (2) 1", "w46a 1"],
  "Father & Son": ["w61a 1"],
  "Alternative Mission ~Photo Shoot~": ["a01a (2) 5", "a02b 5", "a03a (2) 5", "a24a (2) 5"],
  "VR Mission ~Raiden - Sneaking~": ["vs01a 5", "tr01a 5"],
  "VR Mission ~Raiden - Action~": ["wp01a 5", "wp01a (6) 5"],
  "VR Mission ~Snake - Action~": ["wp01a (4) 5", "wp01a (5) 5", "tr03a 5"],
  "VR Mission ~MGS1 Snake - Sneaking~": ["vs01a (3) 5"],
  "VR Mission ~MGS1 Snake - Action~": ["wp01a (3) 5"],
  "Tuxedo Snake": ["vs01a (2) 5", "wp01a (2) 5"],
  "Rush!": ["vs01a (4) 5", "vs01a (5) 5"],
  'VR "Remixed" Sneaking Mission': ["vs01a (6) 5"],
  "VR Variety Mission": ["sp01a 5", "tr05a 5"],
  "Mission In The Dark ~Action~": ["VR alert 2"],
  "Mission In The Dark ~Sneaking~": ["VR alert 4"],
  "vs. Genola": ["sp03a (2) 5"],
  "VR Mission Selection": ["tales 1"],
  "VR Intermission 1": ["tales (2) 1"],
  "VR Intermission 2": ["tales (3) 1"],
  "Easter Eggs Galore!": ["tales (4) 1"],
};
const TITLE_AT = new Map(
  Object.entries(TITLES).flatMap(([title, at]) => at.map((place) => [place, title] as const)),
);

/** The soundtrack's title for a song that plays in these places. */
export const songTitle = (uses: {stage: string; slot: number}[]): string | undefined =>
  uses.map((u) => TITLE_AT.get(u.stage + " " + u.slot)).find(Boolean);

/** Where the story's stages are, in the words of the game's radio calls (docs/konami-mgs2.md). */
const PLACES: [RegExp, string][] = [
  [/^w00b$/, "Olga fight"],
  [/^w00a$/, "Aft deck"],
  [/^w00c$/, "Deck, after the fight"],
  [/^w01a$/, "Deck-A, crew's quarters"],
  [/^w01f$/, "Deck-B to engine room"],
  [/^w01b$/, "Deck-B"],
  [/^w01c$/, "Deck-C"],
  [/^w01d$/, "Deck-D, dining hall"],
  [/^w01e$/, "Bridge"],
  [/^w02/, "Engine room"],
  [/^w03/, "Long corridor"],
  [/^w04a$/, "Hold 1"],
  [/^w04b$/, "Hold 2"],
  [/^w04c$/, "Hold 3, Metal Gear"],
  [/^w11/, "Strut A, bottom"],
  [/^w12b$/, "Strut A, pump room"],
  [/^w12/, "Strut A, roof"],
  [/^w13/, "Connecting bridge A-B"],
  [/^w14/, "Strut B, transformer room"],
  [/^w15/, "Connecting bridge B-C"],
  [/^w16/, "Strut C, dining hall"],
  [/^w17/, "Connecting bridge C-D"],
  [/^w18/, "Strut D, sediment pool"],
  [/^w19/, "Connecting bridge D-E"],
  [/^w20a$/, "Strut E"],
  [/^w20/, "Strut E, heliport"],
  [/^w21/, "Connecting bridge E-F"],
  [/^w22/, "Strut F, warehouse"],
  [/^w23/, "Connecting bridge F-A"],
  [/^w24a$/, "Shell 1 Core, 1F"],
  [/^w24[bce]$/, "Shell 1 Core, B1"],
  [/^w24d$/, "Shell 1 Core, computer room"],
  [/^w25[ab]$/, "Connecting bridge to Shell 2"],
  [/^w25/, "Struts K and L, outside"],
  [/^w28/, "Strut L"],
  [/^w31[ad]$/, "Shell 2 Core, 1F"],
  [/^w31/, "Shell 2 Core, B1"],
  [/^w32/, "Oil fence"],
  [/^w[45]/, "Arsenal Gear"],
  [/^w61/, "Federal Hall"],
];

/** The place of a stage of the story; undefined for the others and for the alert sets. */
export const placeOf = (stage: string): string | undefined => {
  const code = stage.replace(/ \(\d+\)$/, "");
  return partOf(code) === "Tanker" || partOf(code) === "Plant"
    ? PLACES.find(([name]) => name.test(code))?.[1]
    : undefined;
};

/** What to call the alert set of a pack of this stage. */
export function alertName(stage: string, songs: Songs): string {
  const digit = storyDigit(stage);
  if (!digit) return partOf(stage) === "Other" ? "Other alert" : "VR alert";
  if (digit === "0") return "Tanker alert";
  return hasPatterns(alertSongs(songs)) ? "Plant alert" : "Arsenal Gear alert";
}

/** Packs of The Document's music menu; the stages have a song with the same notes in _Substance_. */
const MENU: Record<number, string> = {
  1: "w01a",
  2: "w01f",
  3: "w01b",
  4: "w01c",
  5: "w01d",
  6: "w01e",
  7: "w00b",
  8: "w02a",
  9: "w03a",
  14: "w11a",
  15: "w12b",
  16: "w16b",
  17: "w22a",
  18: "w11b",
  19: "w11c",
  20: "w24d",
  21: "w24c",
  22: "w25a",
  23: "w31a",
  24: "w31f",
  25: "w32a",
  26: "w42a",
  27: "w42a",
  28: "w46a",
  29: "w61a",
};
const MENU_PACKS = 33;

/** The game's stage for pack `k` of a stage's `count`, where the stage is The Document's menu. */
export const menuStage = (stage: string, count: number, k: number): string | undefined =>
  stage === "m_menu" && count === MENU_PACKS ? MENU[k] : undefined;
