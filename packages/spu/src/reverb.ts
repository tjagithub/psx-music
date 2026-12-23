import {REVERB_PRESETS} from "./presets";

const FIR = [
  -1, 0, 2, 0, -10, 0, 35, 0, -103, 0, 266, 0, -616, 0, 1332, 0, -2960, 0, 10246, 16384, 10246, 0,
  -2960, 0, 1332, 0, -616, 0, 266, 0, -103, 0, 35, 0, -10, 0, 2, 0, -1,
];
const TAPS = FIR.length;
const RAM = 0x40000; // halfwords of SPU RAM (512 KiB)
const sat = (v: number): number => (v < -32768 ? -32768 : v > 32767 ? 32767 : v);
const mul = (a: number, b: number): number => Math.floor((a * b) / 32768);
const s16 = (v: number): number => (v << 16) >> 16;

/** SPU reverb unit: runs at 22.05 kHz on a ring buffer in (emulated) SPU RAM, with FIR resampling. */
export class Reverb {
  private ram = new Int16Array(RAM);
  private base = RAM - 8;
  private cur = RAM - 8;
  private r = new Int32Array(32);
  private enabled = false;
  depth = 0x3000;
  /** The preset last set, as an index into REVERB_PRESETS. */
  preset = 0;
  outL = 0;
  outR = 0;
  private inL = new Float64Array(64);
  private inR = new Float64Array(64);
  private upL = new Float64Array(64);
  private upR = new Float64Array(64);
  private hp = 0;
  private odd = false;
  private coreL = 0;
  private coreR = 0;

  setPreset(index: number): void {
    const p = REVERB_PRESETS[index] ?? REVERB_PRESETS[0];
    this.preset = index;
    this.enabled = index > 0 && index < REVERB_PRESETS.length;
    for (let i = 0; i < 32; i++) this.r[i] = p.regs[i];
    for (const i of [2, 3, 4, 5, 6, 7, 8, 9, 30, 31]) this.r[i] = s16(p.regs[i]);
    this.base = (0x80000 - p.size) >> 1;
    this.cur = this.base;
    this.ram.fill(0);
    this.inL.fill(0);
    this.inR.fill(0);
    this.upL.fill(0);
    this.upR.fill(0);
    this.coreL = this.coreR = 0;
  }

  private addr(off: number): number {
    const size = RAM - this.base;
    let a = this.cur - this.base + off;
    a %= size;
    if (a < 0) a += size;
    return this.base + a;
  }
  private rd(off: number): number {
    return this.ram[this.addr(off)];
  }
  private wr(off: number, v: number): void {
    this.ram[this.addr(off)] = sat(v);
  }

  /** Feeds one 44.1 kHz stereo input sample; results land in outL/outR. */
  process(l: number, r: number): void {
    const p = this.hp;
    this.inL[p] = l;
    this.inR[p] = r;
    this.odd = !this.odd;
    if (this.enabled && this.odd)
      this.core(sat(Math.round(this.fir(this.inL, p))), sat(Math.round(this.fir(this.inR, p))));
    this.upL[p] = this.odd ? this.coreL : 0;
    this.upR[p] = this.odd ? this.coreR : 0;
    this.outL = this.enabled ? mul(2 * this.fir(this.upL, p), this.depth) : 0;
    this.outR = this.enabled ? mul(2 * this.fir(this.upR, p), this.depth) : 0;
    this.hp = (p + 1) & 63;
  }

  private fir(h: Float64Array, p: number): number {
    let acc = 0;
    for (let k = 0; k < TAPS; k += 2) acc += FIR[k] * h[(p - k) & 63];
    acc += FIR[19] * h[(p - 19) & 63];
    return acc / 32768;
  }

  private core(inL: number, inR: number): void {
    const r = this.r;
    const [dAPF1, dAPF2, vIIR, vC1, vC2, vC3, vC4, vWALL, vAPF1, vAPF2] = r;
    const q = (i: number): number => r[i] * 4; // address registers are in 8-byte units
    const Lin = mul(inL, r[30]);
    const Rin = mul(inR, r[31]);
    const lsP = this.rd(q(10) - 1);
    const rsP = this.rd(q(11) - 1);
    this.wr(q(10), mul(Lin + mul(this.rd(q(16)), vWALL) - lsP, vIIR) + lsP);
    this.wr(q(11), mul(Rin + mul(this.rd(q(17)), vWALL) - rsP, vIIR) + rsP);
    const ldP = this.rd(q(18) - 1);
    const rdP = this.rd(q(19) - 1);
    this.wr(q(18), mul(Lin + mul(this.rd(q(25)), vWALL) - ldP, vIIR) + ldP);
    this.wr(q(19), mul(Rin + mul(this.rd(q(24)), vWALL) - rdP, vIIR) + rdP);
    let lo =
      mul(vC1, this.rd(q(12)))
      + mul(vC2, this.rd(q(14)))
      + mul(vC3, this.rd(q(20)))
      + mul(vC4, this.rd(q(22)));
    let ro =
      mul(vC1, this.rd(q(13)))
      + mul(vC2, this.rd(q(15)))
      + mul(vC3, this.rd(q(21)))
      + mul(vC4, this.rd(q(23)));
    const la1 = this.rd(q(26) - dAPF1 * 4);
    const ra1 = this.rd(q(27) - dAPF1 * 4);
    lo = sat(lo - mul(vAPF1, la1));
    ro = sat(ro - mul(vAPF1, ra1));
    this.wr(q(26), lo);
    this.wr(q(27), ro);
    lo = sat(mul(lo, vAPF1) + la1);
    ro = sat(mul(ro, vAPF1) + ra1);
    const la2 = this.rd(q(28) - dAPF2 * 4);
    const ra2 = this.rd(q(29) - dAPF2 * 4);
    lo = sat(lo - mul(vAPF2, la2));
    ro = sat(ro - mul(vAPF2, ra2));
    this.wr(q(28), lo);
    this.wr(q(29), ro);
    this.coreL = sat(mul(lo, vAPF2) + la2);
    this.coreR = sat(mul(ro, vAPF2) + ra2);
    this.cur = this.cur + 1 >= RAM ? this.base : this.cur + 1;
  }
}
