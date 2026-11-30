// SPU ADSR envelope generator, ticked at 44.1 kHz (psx-spx "Envelope Operation").
export const OFF = 0;
export const ATTACK = 1;
export const DECAY = 2;
export const SUSTAIN = 3;
export const RELEASE = 4;

export class Envelope {
  level = 0;
  phase = OFF;
  private counter = 0;
  attackExp = false;
  attackRate = 0;
  decayRate = 0;
  sustainLevel = 0x7fff;
  sustainExp = false;
  sustainDec = false;
  sustainRate = 0;
  releaseExp = false;
  releaseRate = 0;

  setAdsr(a1: number, a2: number): void {
    this.attackExp = (a1 & 0x8000) !== 0;
    this.attackRate = (a1 >> 8) & 0x7f;
    this.decayRate = ((a1 >> 4) & 0x0f) << 2;
    this.sustainLevel = Math.min(((a1 & 0x0f) + 1) * 0x800, 0x7fff);
    this.sustainExp = (a2 & 0x8000) !== 0;
    this.sustainDec = (a2 & 0x4000) !== 0;
    this.sustainRate = (a2 >> 6) & 0x7f;
    this.releaseExp = (a2 & 0x20) !== 0;
    this.releaseRate = (a2 & 0x1f) << 2;
  }

  keyOn(): void {
    this.level = 0;
    this.counter = 0;
    this.phase = ATTACK;
  }

  keyOff(): void {
    if (this.phase === OFF) return;
    this.phase = RELEASE;
    this.counter = 0;
  }

  tick(): void {
    switch (this.phase) {
      case ATTACK:
        this.step(this.attackRate, false, this.attackExp, this.attackRate === 0x7f);
        if (this.level >= 0x7fff) {
          this.phase = DECAY;
          this.counter = 0;
        }
        break;
      case DECAY:
        if (this.level > this.sustainLevel) this.step(this.decayRate, true, true, false);
        if (this.level <= this.sustainLevel) {
          this.phase = SUSTAIN;
          this.counter = 0;
        }
        break;
      case SUSTAIN:
        this.step(this.sustainRate, this.sustainDec, this.sustainExp, this.sustainRate === 0x7f);
        break;
      case RELEASE:
        this.step(this.releaseRate, true, this.releaseExp, this.releaseRate === 0x7c);
        if (this.level <= 0) {
          this.level = 0;
          this.phase = OFF;
        }
        break;
    }
  }

  private step(rate: number, dec: boolean, exp: boolean, frozen: boolean): void {
    const shift = rate >> 2;
    let step = 7 - (rate & 3);
    if (dec) step = ~step;
    step = step << Math.max(0, 11 - shift);
    let inc = 0x8000 >> Math.max(0, shift - 11);
    if (exp && !dec && this.level > 0x6000) {
      if (shift < 10) step >>= 2;
      else if (shift >= 11) inc >>= 2;
      else {
        step >>= 1;
        inc >>= 1;
      }
    } else if (exp && dec) step = (step * this.level) >> 15;
    if (!frozen && inc < 1) inc = 1;
    this.counter += inc;
    if (!(this.counter & 0x8000)) return;
    this.counter = 0;
    let lvl = this.level + step;
    if (dec) {
      if (lvl < 0) lvl = 0;
    } else if (lvl > 0x7fff) lvl = 0x7fff;
    this.level = lvl;
  }
}
