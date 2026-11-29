/**
 * The phone's back button (and the browser's) closes whatever is open, one thing per press,
 * before it leaves the site: a dialog, the menu or the layers card, then pages back to the map.
 *
 * Pages and dialogs aren't URLs, so each open layer gets a history entry of its own, added as the
 * person opens it. Back takes one away and we close the top layer. Closing layers some other way
 * (an X, the map) removes their entries, so back never has to be pressed for nothing.
 *
 * Entries are only added in response to a tap or key press: Chrome skips entries a page adds on
 * its own when going back, which would make back jump straight off the site.
 */
import { useUI, currentRoute } from "../state/ui";
import { useShapes } from "../state/shapes";
import { useDrawing } from "../state/drawing";
import { closeVersionDialog } from "./versionPrompt";

type UI = ReturnType<typeof useUI.getState>;

/** How many things are open on top of the map. */
const depthOf = (s: UI) =>
  s.stack.length - 1 + Number(s.shareOpen) + Number(s.settingsOpen) + Number(s.helpPage !== null) + Number(s.versionOpen) + Number(s.layersOpen) + Number(s.menuOpen);

/** Close the thing on top. */
function closeTop() {
  const s = useUI.getState();
  if (s.versionOpen) return closeVersionDialog();
  if (s.shareOpen) return s.set({ shareOpen: false });
  if (s.settingsOpen) return s.set({ settingsOpen: false });
  if (s.helpPage) return s.set({ helpPage: null });
  if (s.menuOpen) return s.set({ menuOpen: false });
  if (s.layersOpen) return s.set({ layersOpen: false });
  if (s.stack.length > 1) {
    const top = currentRoute(s).name;
    if (top === "detail") useShapes.getState().select(null);
    if (top === "draw") useDrawing.getState().set({ points: [], stroke: [] });
    s.back();
  }
}

const entryDepth = () => (history.state as { soaDepth?: number } | null)?.soaDepth ?? 0;
const userActive = () => (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation?.isActive ?? true;

let installed = false;

export function installBackButton() {
  if (installed) return;
  installed = true;
  /** The depth our current history entry stands for. */
  let at = 0;
  /** Popstates we caused ourselves, removing entries. */
  let ownPops = 0;
  let queued = false;

  const goBackTo = (depth: number) => {
    if (depth >= at) return;
    ownPops++;
    history.go(depth - at);
    at = depth;
  };

  // Reloaded while something was open: the page starts closed, so step back to the plain entry.
  if (entryDepth() > 0) {
    at = entryDepth();
    goBackTo(0);
  }

  // Once per burst of changes (closing one page and opening another in the same tap is no change).
  const sync = () => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      const depth = depthOf(useUI.getState());
      if (depth > at) {
        // Something opened without the person asking (a welcome dialog): back will leave the site.
        if (!userActive()) return;
        while (at < depth) history.pushState({ soaDepth: ++at }, "");
      } else if (depth < at) {
        goBackTo(depth);
      }
    });
  };

  useUI.subscribe(sync);
  window.addEventListener("popstate", () => {
    const target = entryDepth();
    if (ownPops > 0) {
      ownPops--;
      at = target;
      return;
    }
    at = target;
    // Back: close things until what's open matches the entry we landed on (usually one thing).
    for (let guard = 0; guard < 20 && depthOf(useUI.getState()) > target; guard++) closeTop();
    // Forward can't reopen what was closed, so undo it.
    goBackTo(depthOf(useUI.getState()));
  });
}
