/** User-level actions shared by panels, overlays and keyboard shortcuts. */
import { useShapes, placedGeometry, type NewShape, type ShapeSource } from "../state/shapes";
import { trackAdd } from "../analytics";
import { useUI, announce } from "../state/ui";
import { toast } from "../state/toasts";
import { fitGeometry, getMap, getPad, panIntoView, settlePadding, visibleCenter } from "../map/mapCore";
import { pinPoint } from "../map/pins";
import { objectById } from "../objects/registry";
import type { Outline } from "../geo/services";
import type { LngLat } from "../geo/geometry";
import { geometryCenter } from "../geo/geometry";

/**
 * Bring a shape into view if it is off screen, too small to see, or bigger than the view;
 * otherwise just make sure its pin is clear of the panels. Call it after opening the shape's page.
 */
export function revealShape(id: string, checkOffscreen = true) {
  if (zoomToIfNeeded(id, checkOffscreen)) return;
  const s = useShapes.getState().shapes.find((x) => x.id === id);
  if (s) panIntoView(pinPoint(s));
}

/**
 * Open a shape's page, and make sure its pin isn't left under the panel that opens with it
 * (on a phone the sheet grows over the lower half of the map).
 */
export function openShape(id: string) {
  useShapes.getState().select(id);
  useUI.getState().go({ name: "detail", id });
  const s = useShapes.getState().shapes.find((x) => x.id === id);
  if (s) panIntoView(pinPoint(s));
}

/** Returns true when it moved the camera. */
function zoomToIfNeeded(id: string, checkOffscreen = false): boolean {
  const s = useShapes.getState().shapes.find((x) => x.id === id);
  const m = getMap();
  if (!s || !m) return false;
  // Judge against the part of the map that stays uncovered once the shape's page is open.
  settlePadding();
  const g = placedGeometry(s);
  const polys = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of polys)
    for (const pt of p[0]) {
      const q = m.project(pt as [number, number]);
      minX = Math.min(minX, q.x); minY = Math.min(minY, q.y); maxX = Math.max(maxX, q.x); maxY = Math.max(maxY, q.y);
    }
  const size = Math.max(maxX - minX, maxY - minY);
  const c = m.getCanvas();
  const pad = getPad();
  const avail = Math.min(c.clientWidth - pad.left - pad.right, c.clientHeight - pad.top - pad.bottom);
  const offscreen = checkOffscreen && (maxX < pad.left || minX > c.clientWidth - pad.right || maxY < pad.top || minY > c.clientHeight - pad.bottom);
  if (offscreen || size < 40 || size > avail * 0.95) {
    fitGeometry(g);
    return true;
  }
  return false;
}

function added(id: string, name: string) {
  useUI.getState().go({ name: "detail", id });
  revealShape(id, false);
  announce(`${name} added to the map`);
}

// Each add is tracked here, so every way of adding a shape is counted. `method` is required,
// so a new caller has to say how the shape was added.

/** Add a searched place, either at the visible center or where it really is. */
export function addPlace(o: Outline, requested: "center" | "origin", method: "search" | "pick" | "example") {
  // From a whole-world view the "middle of the map" is usually open ocean; show it where it really is instead.
  const where = requested === "center" && (getMap()?.getZoom() ?? 10) < 4 ? "origin" : requested;
  const anchor: LngLat = where === "center" ? visibleCenter() : geometryCenter(o.geometry);
  const shape = useShapes.getState().add({
    name: o.name, type: o.type, locality: o.locality, icon: o.icon,
    source: { kind: "osm", key: o.key }, geometry: o.geometry, anchor,
  });
  useUI.getState().pushRecent({ ...o, area: shape.area });
  if (where === "origin") {
    useUI.getState().go({ name: "detail", id: shape.id });
    fitGeometry(placedGeometry(shape));
    announce(`${o.name} added where it really is`);
  } else added(shape.id, o.name);
  trackAdd(method);
  return shape;
}

export function addObject(id: string, method: "object" | "example", at?: LngLat) {
  const obj = objectById(id);
  if (!obj) return;
  const shape = useShapes.getState().add({
    name: obj.name, type: obj.dims, locality: "Reference object", icon: obj.icon,
    source: { kind: "object", id }, anchor: at ?? visibleCenter(),
  });
  added(shape.id, obj.name);
  trackAdd(method, id);
}

/** A drawn or exact-size shape; which one it is says how it was made. */
export function addGenerated(input: Omit<NewShape, "anchor" | "source"> & { source: Extract<ShapeSource, { kind: "drawn" | "exact" }>; anchor?: LngLat }) {
  const shape = useShapes.getState().add({ ...input, anchor: input.anchor ?? visibleCenter() });
  added(shape.id, input.name);
  trackAdd(input.source.kind === "drawn" ? "draw" : "create");
}

export function deleteShape(id: string) {
  const s = useShapes.getState().remove(id);
  if (!s) return;
  const ui = useUI.getState();
  if (ui.stack.some((r) => r.name === "detail" && r.id === id)) ui.home();
  // A visible Undo works on every device, not just with a keyboard shortcut.
  toast({ text: `Deleted ${s.name}`, action: { label: "Undo", run: undo } });
  announce(`${s.name} deleted. Undo is in the message at the bottom of the screen.`);
}

export function duplicateShape(id: string) {
  const m = getMap();
  const s = useShapes.getState().shapes.find((x) => x.id === id);
  if (!s || !m) return;
  const p = m.project(s.anchor);
  const ll = m.unproject([p.x + 40, p.y + 40]);
  const copy = useShapes.getState().duplicate(id, [ll.lng, ll.lat]);
  if (copy) {
    useUI.getState().go({ name: "detail", id: copy.id });
    announce(`Cloned ${s.name}`);
  }
}

export function undo() {
  const before = useShapes.getState().past.length;
  useShapes.getState().undo();
  if (useShapes.getState().past.length !== before) announce("Undone");
}

export function redo() {
  const before = useShapes.getState().future.length;
  useShapes.getState().redo();
  if (useShapes.getState().future.length !== before) announce("Redone");
}
