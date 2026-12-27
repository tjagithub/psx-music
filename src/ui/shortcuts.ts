import type {Instruments} from "./instruments";
import {keyToNote} from "./keyboard";

interface Deps {
  inst: Instruments;
  /** True while the Instruments tab is open, whose note keys come before the shortcuts. */
  noteKeys: () => boolean;
  playPause: () => void;
  time: () => number;
  seek: (sec: number) => void;
  step: (dir: number) => void;
}

/** True for a control that takes the key itself; sliders and checkboxes do not. */
function takesKeys(t: HTMLElement): boolean {
  return (
    t instanceof HTMLSelectElement
    || (t instanceof HTMLInputElement && !(t.type === "range" || t.type === "checkbox"))
  );
}

/** Keyboard: transport shortcuts, and note keys on the Instruments tab. */
export function listenForKeys({inst, noteKeys, playPause, time, seek, step}: Deps): void {
  const held = new Map<string, number>();
  /** Plays the key as a note on the shown program; false when it is not a note key. */
  const auditionKey = (e: KeyboardEvent): boolean => {
    const n = keyToNote(e.key, 48);
    if (n < 0) return false;
    if (!e.repeat && inst.prog >= 0 && !held.has(e.key.toLowerCase())) {
      held.set(e.key.toLowerCase(), n);
      inst.onNote(inst.prog, n, true, 100);
    }
    return true;
  };
  const transportKey = (key: string): void => {
    if (key === "ArrowRight") seek(time() + 5);
    else if (key === "ArrowLeft") seek(Math.max(0, time() - 5));
    else if (key === "n" && !noteKeys()) step(1);
    else if (key === "p" && !noteKeys()) step(-1);
  };
  window.addEventListener("keydown", (e) => {
    if (takesKeys(e.target as HTMLElement)) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.code === "Space") {
      e.preventDefault();
      if (!e.repeat) playPause();
      return;
    }
    if (noteKeys() && auditionKey(e)) return;
    transportKey(e.key);
  });
  window.addEventListener("keyup", (e) => {
    const n = held.get(e.key.toLowerCase());
    if (n === undefined) return;
    held.delete(e.key.toLowerCase());
    inst.onNote(inst.prog, n, false, 0);
  });
}
