// Song titles for known games. A line applies only when the block's id, size and part all match.
// Names come from the PSF game rip: each PSF carries its song data and a part number (byte 0x80170014).

/** Vandal Hearts II (SD_BULK.BIN): block id, KCET chunk size (hex), KDT2 part, title. */
const VANDAL_HEARTS_2 = `
0	15a8	1	The Empress
1	1b78	1	The Resistance
2	4514	1	Warfare on a Hidden Place #1
3	56e0	1	Warfare on a Hidden Place #2
4	3ff0	1	Warfare on a Hidden Place #3
5	550c	1	Warfare on a Constructions
6	52f8	1	Warfare on a Mountain
7	53d8	1	Warfare on a Plain
8	3d58	1	Warfare on a Ruin
9	3dd8	1	Warfare on a Sea
10	435c	1	The Hero's Theme
11	3a70	1	Warfare on a Town
12	421c	1	Warfare on a Water's Edge
13	3114	1	Warfare on a Forest
14	1068	1	Destiny
15	201c	1	The Chivalrous Robber
16	2ea4	1	The Wizard
16	2ea4	2	The Wizard and the Cardinal
16	2ea4	3	Introduction to "The Wizard"
16	2ea4	4	Continuation of Scene
16	2ea4	5	A Weird Wind
17	424	1	VandalHearts2 901
18	1b74	1	The Capital
19	1d94	1	Political Issues
20	900	1	The Wrong for the Justice
21	264	1	Fanfare: Level Up
22	6e4c	1	Madness People
23	2b00	1	The Whole Map (Theme of "Vandal Hearts II")
24	29e0	1	Going to Warfare
25	3150	1	The Hometown
26	1a64	1	Peace
26	1a64	2	Scene: The Windmill
27	146c	1	The Powerless People
27	146c	3	Introduction to "The Powerless People" #1
28	509c	1	Attack (Metamorphosis based on Theme)
29	fd0	1	Suspicion
30	556c	1	A Crisis (Metamorphosis based on Theme)
31	6bd8	1	Overture
32	61f0	1	The Two Trains Travel Side by Side (Metamorphosis based on Theme)
32	61f0	2	Traveling on the Train #2
33	228	1	Fanfare: Finding of a Treasure
34	2d0	1	The GENESIS
35	e7c	1	Destiny and Will
35	e7c	2	Scene: Field
36	15e4	1	Mission Successful
36	15e4	3	The Lover's Death
46	3228	1	A Massacre
46	3228	2	Title
47	29a0	1	Tension
58	5c2c	1	Urgent Stop of the Train - The Hero's Theme
58	5c2c	2	Traveling on the Train #1
59	45e0	1	Confrontation against Enemies (Metamorphosis based on Theme)
59	45e0	2	Scene: The Wharf
60	412c	1	Weird Mood (Metamorphosis based on Theme)
61	4380	1	The Trade City
62	11e8	1	The EAST Area
63	1bf4	1	The WEST Area
64	16fc	1	The MINE-PRISON
65	c50	1	The History
66	71c	1	The Destiny Changes Everything
67	1d74	1	A Meeting
67	1d74	2	Continuation of Scene
68	808	1	Power of Will
69	9f0	1	Will
70	1d44	1	A Room of the Clan of Nobles
70	1d44	2	Scene: Night
71	e54	1	The Ruins
72	6dc	1	Invitation to the Club
73	33fc	1	The Club
74	5a4	1	Mission Failure
75	288c	1	VandalHearts2 902
79	14d24	1	Epilogue and Staff Credit
80	31c8	1	Finale
80	31c8	2	Peace
81	4618	1	The Wizard's Last Moment
81	4618	3	The Falling Down of the Sanctuary
`;

/** Parses "id<TAB>size-hex<TAB>part<TAB>title" lines into a lookup keyed "id:size:part". */
export function parseTitles(text: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const line of text.split("\n")) {
    const [id, size, part, title] = line.split("\t");
    if (title) m.set(`${+id}:${parseInt(size, 16)}:${+part}`, title.trim());
  }
  return m;
}

let kdt: Map<string, string> | null = null;

/** Title of part `part` of the KDT block `id` whose KCET chunk is `size` bytes, if known. */
export function kdtTitle(id: number, size: number, part: number): string | undefined {
  kdt ??= parseTitles(VANDAL_HEARTS_2);
  return kdt.get(`${id}:${size}:${part}`);
}
