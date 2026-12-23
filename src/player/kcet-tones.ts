import type {Program, Tone} from "@psx/formats/vab";

/** One NRPN tone edit of Konami's KCET driver (0x800e9f78): field = NRPN 98, v = CC 6. */
function editTone(t: Tone, field: number, v: number): void {
  const down = 127 - v;
  if (field === 1) t.mode = v;
  else if (field === 2) t.min = v;
  else if (field === 3) t.max = v;
  else if (field === 4) t.adsr1 = (t.adsr1 & 0xff) | (down << 8);
  else if (field === 5) t.adsr1 = (t.adsr1 & 0xff) | (down << 8) | 0x8000;
  else if (field === 6) t.adsr1 = (t.adsr1 & 0xff0f) | ((v << 1) & 0xf0);
  else if (field === 7) t.adsr1 = (t.adsr1 & 0xfff0) | (v >> 3);
  else if (field === 8) t.adsr2 = (t.adsr2 & 0x603f) | (down << 6);
  else if (field === 9) t.adsr2 = (t.adsr2 & 0x603f) | (down << 6) | 0x8000;
  else if (field === 10) t.adsr2 = (t.adsr2 & 0xffc0) | (down >> 3);
  else if (field === 11) t.adsr2 = (t.adsr2 & 0xffc0) | (down >> 3) | 0x20;
  else if (field === 12) t.adsr2 = v <= 64 ? t.adsr2 | 0x4000 : t.adsr2 & 0xbfff;
}

/** The bank as a song has edited it: later notes of the program use its edited tones. */
export class ToneEdits {
  private readonly edits = new Map<Tone, Tone>();

  /** An edit's a is tone (16 = all) * 32 + field; field 13 puts the envelope back. */
  edit(prog: Program | null | undefined, a: number, v: number): void {
    const slot = a >> 5;
    const field = a & 31;
    prog?.tones.forEach((t, i) => {
      if (slot < 16 && slot !== (t.slot ?? i)) return;
      const own = this.edits.get(t) ?? {...t};
      this.edits.set(t, own);
      if (field === 13) Object.assign(own, {adsr1: t.adsr1, adsr2: t.adsr2});
      else editTone(own, field, v);
    });
  }

  /** CC 119: every tone of the bank gets its envelope back (0x800e1ca8). */
  restore(): void {
    for (const [t, own] of this.edits) Object.assign(own, {adsr1: t.adsr1, adsr2: t.adsr2});
  }

  tones(prog: Program): Tone[] {
    return prog.tones.map((t) => this.edits.get(t) ?? t);
  }
}
