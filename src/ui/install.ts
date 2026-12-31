import {h} from "./dom";

/** Chrome's and Edge's offer to install; other browsers never send it. */
interface InstallEvent extends Event {
  prompt(): Promise<unknown>;
}

/**
 * Where a browser that can't be asked to install keeps the command: the Mac's Dock or the Home
 * Screen.
 */
export function manualInstall(ua: string, touchPoints: number): "dock" | "home" | undefined {
  // an iPad calls itself a Mac
  if (/iPhone|iPad/.test(ua) || (ua.includes("Macintosh") && touchPoints > 1)) return "home";
  if (!ua.includes("Macintosh") || /Chrom|Edg|Firefox/.test(ua)) return undefined;
  return Number(/Version\/(\d+)/.exec(ua)?.[1]) >= 17 ? "dock" : undefined;
}

const installed = (): boolean =>
  matchMedia("(display-mode: standalone)").matches
  || (navigator as {standalone?: boolean}).standalone === true;

const dockHelp = () => [
  h("p", {}, "In the menu bar at the top of the screen, choose:"),
  h(
    "div",
    {class: "mac-menu"},
    h("b", {}, "File"),
    h("div", {}, h("span", {}, "Share…"), h("span", {class: "pick"}, "Add to Dock…")),
  ),
];
const homeHelp = () => [
  h(
    "p",
    {},
    "Tap your browser's ",
    h("b", {}, "Share"),
    " button, then ",
    h("b", {}, "Add to Home Screen"),
    ".",
  ),
];

/** The Install app button, shown only where the app can be installed and isn't yet. */
export class Install {
  private readonly help = h("div", {class: "install-help", hidden: true});
  private readonly btn = h(
    "button",
    {class: "btn", hidden: true, onclick: () => void this.run()},
    "Install app",
  );
  readonly els = [this.btn, this.help];
  private offer?: InstallEvent;

  constructor() {
    if (installed()) return;
    const manual = manualInstall(navigator.userAgent, navigator.maxTouchPoints);
    if (manual) {
      this.help.append(...(manual === "dock" ? dockHelp() : homeHelp()));
      this.btn.hidden = false;
    }
    window.addEventListener("beforeinstallprompt", (e) => {
      this.offer = e as InstallEvent;
      this.btn.hidden = false;
    });
    window.addEventListener("appinstalled", () => {
      this.btn.hidden = this.help.hidden = true;
    });
  }

  private async run(): Promise<void> {
    if (!this.offer) {
      this.help.hidden = !this.help.hidden;
      return;
    }
    // an offer works once; the browser sends another if this one is turned down
    const {offer} = this;
    this.offer = undefined;
    this.btn.hidden = true;
    await offer.prompt();
  }
}

/** Keeps the app for offline use. Only a build has the service worker. */
export function keepOffline(): void {
  if (import.meta.env.PROD && "serviceWorker" in navigator)
    navigator.serviceWorker.register("./sw.js").catch(console.warn);
}
