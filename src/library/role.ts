/** What a bank or song is for, as far as its names tell. */
export type Role = "music" | "sfx" | "voice";

const VOICE = /VOICE|SPEAK|ANNOUNCE|NARRAT|DIALOG/;
const SFX = /SFX|EFFECT|^(SE|FX)\d*$|FX$/;
const MUSIC = /BGM|MUSIC|^(MUS|MUSI|MIDI|SEQ|SONGS?)\d*$/;

function nameRole(name: string): Role | undefined {
  const words = name
    .toUpperCase()
    .replace(/\.[^.]*$/, "")
    .split(/[^A-Z0-9]+/)
    .filter(Boolean);
  if (words.some((w) => VOICE.test(w))) return "voice";
  if (words.some((w) => SFX.test(w))) return "sfx";
  if (words.some((w) => MUSIC.test(w))) return "music";
  return undefined;
}

/** Reads the role from the archive entry name, then the file name, then each folder up from it. */
export function roleOf(file: string, entry?: string): Role | undefined {
  const parts = file.split(/[\\/]/).filter(Boolean).reverse();
  for (const n of entry ? [entry, ...parts] : parts) {
    const r = nameRole(n);
    if (r) return r;
  }
  return undefined;
}
