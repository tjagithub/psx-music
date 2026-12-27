import {effect} from "@preact/signals-core";
import type {TrackEntry} from "../library/library";
import {h} from "./dom";
import type {Session, TabId} from "./session";

/** One tab: its element, and what it does when shown and on each frame. */
export interface View {
  id: TabId;
  label: string;
  el: HTMLElement;
  /** Whether what is on has data for this tab; the tab is greyed out when it has none. */
  hasData?(): boolean;
  /** The tab was clicked, before it is shown; `open` when it already was. */
  onClick?(open: boolean): void;
  onShow?(): void;
  drawSong?(time: number): void;
  drawTrack?(track: TrackEntry, time: number): void;
}

/** The tab bar, and the view it has open. */
export class Tabs {
  readonly el = h("nav", {class: "tabs"});

  constructor(
    private readonly session: Session,
    readonly views: View[],
  ) {
    for (const v of views) {
      const onclick = () => {
        v.onClick?.(session.tab.value === v.id);
        this.show(v.id);
      };
      const b = h("button", {class: "tab", onclick}, v.label);
      b.dataset.tab = v.id;
      this.el.append(b);
      effect(() => {
        const none = v.hasData?.() === false;
        b.disabled = none;
        b.title = none ? "Nothing to show here for what is playing" : "";
      });
      effect(() => {
        const open = session.tab.value === v.id;
        v.el.hidden = !open;
        b.classList.toggle("sel", open);
      });
    }
  }

  private get view(): View | undefined {
    return this.views.find((v) => v.id === this.session.tab.value);
  }

  show(id: TabId): void {
    this.session.tab.value = id;
    this.view?.onShow?.();
  }

  drawSong(time: number): void {
    this.view?.drawSong?.(time);
  }

  drawTrack(track: TrackEntry, time: number): void {
    this.view?.drawTrack?.(track, time);
  }
}
