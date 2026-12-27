import {ATTACK_MODE, RELEASE_MODE, SUSTAIN_MODE} from "@psx/formats/seq";
import {LINEAR} from "@psx/formats/mgs-track";

/** AR, DR, SL, SR, RR, an unused slot (RELEASE_CUT), then the attack, sustain and release modes. */
export const freshAdsr = (): number[] => Array(RELEASE_MODE).fill(-1);

/** Replaces ADSR register fields with the overrides that are set. */
export function overrideAdsr(a1: number, a2: number, o: number[]): [number, number] {
  if (o[0] >= 0) a1 = (a1 & ~0x7f00) | ((o[0] & 0x7f) << 8);
  // MGS overrides also set the curve: linear attack, linear falling sustain, linear release
  if (o[0] >= 0 && o[0] & LINEAR) a1 &= ~0x8000;
  if (o[3] >= 0 && o[3] & LINEAR) a2 = (a2 & ~0xe000) | 0x4000;
  if (o[4] >= 0 && o[4] & LINEAR) a2 &= ~0x20;
  if (o[1] >= 0) a1 = (a1 & ~0xf0) | ((o[1] & 0xf) << 4);
  if (o[2] >= 0) a1 = (a1 & ~0xf) | (o[2] & 0xf);
  if (o[3] >= 0) a2 = (a2 & ~0x1fc0) | ((o[3] & 0x7f) << 6);
  if (o[4] >= 0) a2 = (a2 & ~0x1f) | (o[4] & 0x1f);
  return overrideModes(a1, a2, o);
}

function overrideModes(a1: number, a2: number, o: number[]): [number, number] {
  const [attack, sustain, release] = [ATTACK_MODE, SUSTAIN_MODE, RELEASE_MODE].map((f) => o[f - 1]);
  if (attack >= 0) a1 = (a1 & ~0x8000) | ((attack & 4) << 13);
  if (sustain >= 0) a2 = (a2 & ~0xc000) | ((sustain & 6) << 13);
  if (release >= 0) a2 = (a2 & ~0x20) | ((release & 4) << 3);
  return [a1, a2];
}
