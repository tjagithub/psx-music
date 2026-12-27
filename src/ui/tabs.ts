import type {TrackEntry} from "../library/library";
import {h} from "./dom";

export type TabId = "viz" | "rack" | "inst" | "banks" | "spec" | "subs" | "sun";

/** One tab: its element, and what it does when shown and on each frame. */
export interface View {
  id: TabId;
  label: string;
  el: HTMLElement;
  /** The tab was clicked, before it is shown; `open` when it already was. */
  onClick?(open: boolean): void;
  onShow?(): void;
  drawSong?(time: number): void;
  drawTrack?(track: TrackEntry, time: number): void;
}

/** The tab bar, and which view is open. */
export class Tabs {
  readonly el = h("nav", {class: "tabs"});
  private readonly buttons = new Map<TabId, HTMLButtonElement>();

  constructor(
    readonly views: View[],
    private view: View = views[0],
  ) {
    for (const v of views) {
      const onclick = () => {
        v.onClick?.(v === this.view);
        this.show(v.id);
      };
      const b = h("button", {class: "tab", onclick}, v.label);
      b.dataset.tab = v.id;
      this.buttons.set(v.id, b);
      this.el.append(b);
    }
    this.show(this.view.id);
  }

  get open(): TabId {
    return this.view.id;
  }

  show(id: TabId): void {
    this.view = this.views.find((v) => v.id === id) ?? this.view;
    for (const v of this.views) {
      v.el.hidden = v !== this.view;
      this.buttons.get(v.id)?.classList.toggle("sel", v === this.view);
    }
    this.view.onShow?.();
  }

  drawSong(time: number): void {
    this.view.drawSong?.(time);
  }

  drawTrack(track: TrackEntry, time: number): void {
    this.view.drawTrack?.(track, time);
  }
}
