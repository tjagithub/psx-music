import { fit, h, isBlack, noteName } from './dom';

/** Playable piano canvas (mouse/touch). Lit keys come from sounding audition voices. */
export class Keyboard {
  readonly el = h('canvas', { class: 'piano' });
  lo = 36;
  hi = 96;
  lit = new Map<number, number>();
  private down = -1;
  onNote: (note: number, on: boolean, vel: number) => void = () => {};

  constructor() {
    const at = (e: PointerEvent) => {
      const r = this.el.getBoundingClientRect();
      return this.keyAt(e.clientX - r.left, e.clientY - r.top, r.width, r.height);
    };
    this.el.addEventListener('pointerdown', (e) => {
      this.el.setPointerCapture(e.pointerId);
      const k = at(e);
      if (k.note >= 0) this.press(k.note, k.vel);
    });
    this.el.addEventListener('pointermove', (e) => {
      if (this.down < 0) return;
      const k = at(e);
      if (k.note >= 0 && k.note !== this.down) this.press(k.note, k.vel);
    });
    const up = () => {
      if (this.down >= 0) this.onNote(this.down, false, 0);
      this.down = -1;
    };
    this.el.addEventListener('pointerup', up);
    this.el.addEventListener('pointercancel', up);
  }

  private press(note: number, vel: number): void {
    if (this.down >= 0) this.onNote(this.down, false, 0);
    this.down = note;
    this.onNote(note, true, vel);
  }

  private whites(): number[] {
    const w: number[] = [];
    for (let n = this.lo; n <= this.hi; n++) if (!isBlack(n)) w.push(n);
    return w;
  }

  private keyAt(x: number, y: number, W: number, H: number): { note: number; vel: number } {
    const whites = this.whites();
    const ww = W / whites.length;
    const vel = Math.round(40 + 87 * Math.min(1, y / H));
    if (y < H * 0.6) {
      for (let i = 0; i < whites.length; i++) {
        const b = whites[i] + 1;
        if (b > this.hi || !isBlack(b)) continue;
        const bx = (i + 1) * ww - ww * 0.32;
        if (x >= bx && x < bx + ww * 0.64) return { note: b, vel };
      }
    }
    const i = Math.floor(x / ww);
    return { note: whites[i] ?? -1, vel };
  }

  draw(): void {
    const ctx = fit(this.el);
    const W = this.el.clientWidth;
    const H = this.el.clientHeight;
    const whites = this.whites();
    const ww = W / whites.length;
    ctx.clearRect(0, 0, W, H);
    ctx.font = '9px system-ui, sans-serif';
    whites.forEach((n, i) => {
      const lv = this.lit.get(n) ?? (n === this.down ? 1 : 0);
      ctx.fillStyle = lv ? 'rgba(122,162,247,' + (0.45 + 0.55 * lv) + ')' : '#d8dee9';
      ctx.fillRect(i * ww + 0.5, 0, ww - 1, H);
      if (n % 12 === 0) {
        ctx.fillStyle = '#4b5563';
        ctx.fillText(noteName(n), i * ww + 3, H - 5);
      }
    });
    whites.forEach((n, i) => {
      const b = n + 1;
      if (b > this.hi || !isBlack(b)) return;
      const lv = this.lit.get(b) ?? (b === this.down ? 1 : 0);
      ctx.fillStyle = lv ? 'rgba(122,162,247,' + (0.5 + 0.5 * lv) + ')' : '#1f2630';
      ctx.fillRect((i + 1) * ww - ww * 0.32, 0, ww * 0.64, H * 0.6);
    });
  }
}

const ROW1 = 'zsxdcvgbhnjm';
const ROW2 = 'q2w3er5t6y7ui9o0p';

/** Maps a computer key to a note (two rows, tracker style) relative to the base C. */
export function keyToNote(key: string, base: number): number {
  const k = key.toLowerCase();
  const a = ROW1.indexOf(k);
  if (a >= 0) return base + a;
  const b = ROW2.indexOf(k);
  return b >= 0 ? base + 12 + b : -1;
}
