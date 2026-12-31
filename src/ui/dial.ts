import {h} from "./dom";

/** Pixels of drag for 100%. */
const TRAVEL = 150;
const STEPS = new Map([
  ["ArrowUp", 1],
  ["ArrowDown", -1],
  ["PageUp", 10],
  ["PageDown", -10],
  ["Home", -Infinity],
  ["End", Infinity],
]);
const clamp = (pct: number, max: number): number => Math.min(max, Math.max(0, Math.round(pct)));

/** The percentage after a key press, or undefined for a key the dial leaves alone. */
export function dialKey(pct: number, key: string, max = 100): number | undefined {
  const step = STEPS.get(key);
  return step === undefined ? undefined : clamp(pct + step, max);
}

/** The percentage after a drag of dy pixels from where it began; up is more. */
export const dialDrag = (from: number, dy: number, max = 100): number =>
  clamp(from - (dy * 100) / TRAVEL, max);

/** A dial from 0 to max% with its value in the centre: drag up or down, or use the arrow keys. */
export class Dial {
  readonly el: HTMLElement;
  private readonly text = h("span");
  private pct = 0;
  private drag?: {y: number; from: number};

  constructor(
    label: string,
    title: string,
    private readonly input: (value: number) => void,
    private readonly max = 100,
  ) {
    this.el = h("div", {class: "dial", role: "slider", tabIndex: 0, title}, this.text);
    this.el.setAttribute("aria-label", label);
    this.el.setAttribute("aria-valuemin", "0");
    this.el.setAttribute("aria-valuemax", String(max));
    this.el.onpointerdown = (e) => {
      if (e.button) return;
      this.el.setPointerCapture(e.pointerId);
      this.drag = {y: e.clientY, from: this.pct};
    };
    this.el.onpointermove = (e) => {
      if (this.drag) this.change(dialDrag(this.drag.from, e.clientY - this.drag.y, this.max));
    };
    this.el.onlostpointercapture = () => (this.drag = undefined);
    this.el.onkeydown = (e) => {
      const to =
        e.metaKey || e.ctrlKey || e.altKey ? undefined : dialKey(this.pct, e.key, this.max);
      if (to === undefined) return;
      e.preventDefault();
      this.change(to);
    };
  }

  /** Shows a value (1 is 100%) without reporting it. */
  set(value: number): void {
    this.pct = clamp(value * 100, this.max);
    this.text.textContent = this.pct + "%";
    this.el.style.setProperty("--at", String(this.pct / this.max));
    this.el.setAttribute("aria-valuenow", String(this.pct));
    this.el.setAttribute("aria-valuetext", this.pct + "%");
  }

  private change(pct: number): void {
    if (pct === this.pct) return;
    this.set(pct / 100);
    this.input(pct / 100);
  }
}
