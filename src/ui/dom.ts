type Kid = Node | string | number | null | undefined | false;

function setProp(el: HTMLElement, k: string, v: unknown): void {
  if (v === undefined || v === null || v === false) return;
  if (k.startsWith("on") && typeof v === "function")
    el.addEventListener(k.slice(2), v as EventListener);
  else if (k === "class") el.className = String(v);
  else if (k === "style") el.style.cssText = String(v);
  else if (k in el) (el as unknown as Record<string, unknown>)[k] = v;
  else el.setAttribute(k, String(v));
}

/** Tiny element builder: props become properties when the element has them, else attributes. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> = {},
  ...kids: Kid[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) setProp(el, k, v);
  for (const c of kids)
    if (c !== null && c !== undefined && c !== false)
      el.append(typeof c === "number" ? String(c) : c);
  return el;
}

const BASE = [
  "#ff6b6b",
  "#ffa94d",
  "#ffd43b",
  "#a9e34b",
  "#51cf66",
  "#38d9a9",
  "#3bc9db",
  "#4dabf7",
  "#748ffc",
  "#9775fa",
  "#da77f2",
  "#f783ac",
  "#ff8787",
  "#ffc078",
  "#8ce99a",
  "#99e9f2",
];
// Channels 17–32 (driver formats) reuse the palette in a paler tint; the last entry is audition grey.
const pale = (c: string) =>
  "#"
  + [1, 3, 5]
    .map((i) =>
      Math.round((parseInt(c.slice(i, i + 2), 16) + 255) / 2)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("");
export const CH_COLORS = [...BASE, ...BASE.map(pale), "#ced4da"];
export const chColor = (c: number): string =>
  CH_COLORS[c >= 0 && c < CH_COLORS.length ? c : CH_COLORS.length - 1];

const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export const noteName = (n: number): string =>
  NAMES[((n % 12) + 12) % 12] + (Math.floor(n / 12) - 1);
const BLACK = [false, true, false, true, false, false, true, false, true, false, true, false];
export const isBlack = (n: number): boolean => BLACK[((n % 12) + 12) % 12];

export function fmtTime(s: number): string {
  const t = Math.max(0, s);
  return Math.floor(t / 60) + ":" + String(Math.floor(t % 60)).padStart(2, "0");
}

export function fmtBytes(n: number): string {
  return n < 1024
    ? n + " B"
    : n < 1 << 20
      ? (n / 1024).toFixed(1) + " KiB"
      : (n / (1 << 20)).toFixed(1) + " MiB";
}

/** Sizes a canvas backing store to its CSS box at device pixel ratio; returns a CSS-pixel context. */
export function fit(c: HTMLCanvasElement): CanvasRenderingContext2D {
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(c.clientWidth * dpr));
  const hh = Math.max(1, Math.round(c.clientHeight * dpr));
  if (c.width !== w || c.height !== hh) {
    c.width = w;
    c.height = hh;
  }
  const ctx = c.getContext("2d") as CanvasRenderingContext2D;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

export function download(blob: Blob, name: string): void {
  const a = h("a", {
    href: URL.createObjectURL(blob),
    download: name.replaceAll(/[\\/:*?"<>|@#]+/g, "_"),
  });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
