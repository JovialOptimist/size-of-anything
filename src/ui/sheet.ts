/**
 * The phone sheet's heights, and how much of the map the panels cover for the page that's open.
 * Shared by the sheet itself and by anything that moves the camera as a page opens.
 */
import { useUI, currentRoute, type Route, type SheetSnap } from "../state/ui";
import type { Pad } from "../map/mapCore";

export const DESKTOP_QUERY = "(min-width: 768px)";
/** Room for the buttons along the top of the map on phones. */
const TOP_CONTROLS = 60;

export const viewportHeight = () => window.visualViewport?.height ?? window.innerHeight;

export function sheetHeights(route: Route["name"], vh = viewportHeight(), homePeek = useUI.getState().homePeek): Record<SheetSnap, number> {
  // Home's small size is just the handle and the search box (measured, so a bigger text size still
  // fits); drawing's fits its tools.
  const peek = route === "home" ? homePeek : route === "draw" ? 240 : 196;
  return { peek, half: Math.round(vh * 0.5), full: vh - 64 };
}

/** The map padding for a sheet of this height: the map's "middle" is the middle of what's left. */
export const sheetPadding = (sheetHeight: number, vh = viewportHeight()): Pad => ({
  left: 0, top: TOP_CONTROLS, right: 0, bottom: Math.min(sheetHeight, Math.round(vh * 0.5)),
});

export const panelPadding = (): Pad => ({ left: window.matchMedia("(max-width: 1000px)").matches ? 332 : 392, top: 0, right: 0, bottom: 0 });

/** The padding the map should have once the page that's open now has finished opening. */
export function targetPadding(): Pad {
  if (window.matchMedia(DESKTOP_QUERY).matches) return panelPadding();
  const s = useUI.getState();
  return sheetPadding(sheetHeights(currentRoute(s).name)[s.sheetSnap]);
}
