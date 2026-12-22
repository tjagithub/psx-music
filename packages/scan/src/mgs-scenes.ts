/** Scene sets for clips no codec call plays: exact clips in `ranges`, whole runs in `spans` (sectors in VOX.DAT). */
export const SCENES: {set: string; ranges: [number, number][]; spans?: [number, number][]}[] = [
  {
    set: "Helipad",
    ranges: [
      [8992, 9205], // EU: the radar tutorial, the front-door advice
      [10467, 10855],
      [8988, 9205], // Japan
      [9664, 10043],
      [8965, 9179], // Integral
      [10444, 10835],
      [94734, 94744], // EU: "A surveillance camera?"; Japan and Integral follow
      [98067, 98075],
      [94739, 94749],
    ],
  },
  {
    set: "Konami Logo",
    ranges: [
      [94744, 94879], // EU, Japan, Integral
      [98075, 98210],
      [94749, 94884],
    ],
  },
  {
    set: "Walkway",
    ranges: [
      [38384, 38397], // EU, Japan, Integral
      [39284, 39295],
      [38374, 38387],
    ],
  },
  {
    set: "Snowfield",
    ranges: [
      [95778, 95782], // EU, Integral (Japan has no such clip)
      [95784, 95788],
    ],
  },
  {
    set: "Truck",
    ranges: [
      [10855, 10867], // EU: the guard's lines on the truck, then two clips with no text
      [10867, 10876],
      [10876, 10884],
      [10884, 10898],
      [10898, 10914],
      [10914, 10950],
      [10950, 10971],
      [10043, 10051], // Japan
      [10051, 10058],
      [10058, 10065],
      [10065, 10077],
      [10077, 10093],
      [10093, 10129],
      [10129, 10150],
      [10835, 10847], // Integral
      [10847, 10856],
      [10856, 10864],
      [10864, 10878],
      [10878, 10894],
      [10894, 10930],
      [10930, 10951],
    ],
  },
  {
    set: "Game over",
    ranges: [],
    spans: [
      [93382, 94723], // EU: clips 1069-1081 and 1088-1098
      [94904, 95662],
      [97169, 98058], // Japan
      [98231, 98740],
      [93387, 94728], // Integral
      [94909, 95668],
    ],
  },
  {
    set: "VR missions",
    ranges: [],
    spans: [
      [95662, 95768], // EU: clips 1099-1105
      [98740, 98877], // Japan
      [95668, 95774], // Integral
    ],
  },
];

/** The scene set of a clip at these sectors from the start of its file. */
export const sceneOf = (at: number, end: number): string | undefined =>
  SCENES.find(
    (s) => s.ranges.some(([a, b]) => a === at && b === end) || s.spans?.some(([a, b]) => a <= at && end <= b),
  )?.set;
