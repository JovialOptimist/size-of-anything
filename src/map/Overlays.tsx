/**
 * Everything drawn over the map in screen space: a pin with a name tag for every
 * shape (the move handle), the rotate handle, the optional floating toolbar, and
 * portals for off-screen shapes. Positions update every frame the map moves.
 */
import { useEffect, useReducer, type WheelEvent as ReactWheelEvent } from "react";
import { flushSync } from "react-dom";
import { RotateCw, RotateCcw, Copy, Trash2, PanelLeftOpen } from "lucide-react";
import { flyToPoint, getMap, getPad, shapePaint, PICTURE_TINT } from "./mapCore";
import { startMove, startRotate, useLive, rotateBy, getDragLocal } from "./interaction";
import { setPinHover } from "./hover";
import { pinAt, pinPoint, shapeBBox } from "./pins";
import { shapeColor } from "./palette";
import { insideShown, useShapes, type Shape } from "../state/shapes";
import { FILL_OPACITY, useIsDark, useSettings } from "../state/settings";
import { useUI } from "../state/ui";
import { ShapeIcon } from "../ui/icons";
import { duplicateShape, deleteShape, openShape } from "../ui/actions";
import { place, type LngLat } from "../geo/geometry";
import { hasPicture } from "./contents";

/**
 * Re-render in the same frame the map moves. MapLibre fires "move" inside its own
 * animation frame; flushing React right after that handler (in a microtask, before
 * the browser paints) keeps the HTML pins locked to the WebGL map instead of a frame behind.
 */
function useMapTick() {
  const [, bump] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    let pending = false;
    let attached: ReturnType<typeof getMap> = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const on = () => {
      if (pending) return;
      pending = true;
      queueMicrotask(() => {
        pending = false;
        flushSync(bump);
      });
    };
    const attach = () => {
      attached = getMap();
      if (!attached) {
        retry = setTimeout(attach, 200);
        return;
      }
      attached.on("move", on);
      attached.on("resize", on);
      attached.on("styledata", on);
      bump();
    };
    attach();
    // Portals keep clear of the panel, so follow it while it opens, closes or switches style.
    let frame = 0;
    const followPanel = () => {
      cancelAnimationFrame(frame);
      const until = performance.now() + 400;
      const step = () => {
        bump();
        if (performance.now() < until) frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
      setTimeout(bump, 450);
    };
    const unsubUI = useUI.subscribe((s, prev) => {
      if (s.stack !== prev.stack) followPanel();
    });
    // And once more when it settles, in case frames were throttled along the way.
    const onSettled = (e: TransitionEvent) => {
      if ((e.target as HTMLElement).matches?.(".dock, .panel")) bump();
    };
    document.addEventListener("transitionend", onSettled);
    return () => {
      document.removeEventListener("transitionend", onSettled);
      cancelAnimationFrame(frame);
      unsubUI();
      clearTimeout(retry);
      attached?.off("move", on);
      attached?.off("resize", on);
      attached?.off("styledata", on);
    };
  }, []);
}

/** Send wheel events that land on overlay elements to the map, so scrolling over a pin still zooms. */
function forwardWheel(e: ReactWheelEvent) {
  const canvas = getMap()?.getCanvas();
  if (!canvas) return;
  const n = e.nativeEvent;
  canvas.dispatchEvent(new WheelEvent("wheel", { deltaX: n.deltaX, deltaY: n.deltaY, deltaMode: n.deltaMode, clientX: n.clientX, clientY: n.clientY, ctrlKey: n.ctrlKey, shiftKey: n.shiftKey, bubbles: true, cancelable: true }));
}

const RAD = Math.PI / 180;
/** Great-circle angle between two points, in degrees. */
function angleBetween(a: LngLat, b: LngLat) {
  const c = Math.sin(a[1] * RAD) * Math.sin(b[1] * RAD) + Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.cos((a[0] - b[0]) * RAD);
  return Math.acos(Math.max(-1, Math.min(1, c))) / RAD;
}

export default function Overlays() {
  useMapTick();
  const shapes = useShapes((s) => s.shapes);
  const selectedId = useShapes((s) => s.selectedId);
  const live = useLive();
  const mode = useUI((s) => s.mode);
  const basemap = useSettings((s) => s.basemap);
  const showToolbar = useSettings((s) => s.showToolbar);
  const labels = useSettings((s) => s.labels);
  const showMarkers = useSettings((s) => s.showMarkers);
  const fill = useSettings((s) => s.fill);
  const seenDragHint = useSettings((s) => s.seenDragHint);
  const isDark = useIsDark();
  const darkMap = basemap === "satellite" || isDark;
  const m = getMap();
  if (!m || !m.getStyle?.()) return null;

  const canvas = m.getCanvas();
  const W = canvas.clientWidth, H = canvas.clientHeight;
  const pad = getPad();
  // What's really visible: the screen, minus the phone sheet and whatever panel covers a whole side
  // right now (not the map padding, which assumes the docked panel is open). Smaller controls
  // are obstacles that portals slide around.
  const { view, obstacles } = visibleArea(m.getContainer(), W, H, pad);
  const globe = m.getProjection?.()?.type === "globe";
  const center = m.getCenter();

  const items = shapes
    .map((s) => {
      const isLive = live.id === s.id;
      const pin = isLive ? pinAt(s, live.anchor, live.rotation, live.scale) : pinPoint(s);
      // On the globe, skip shapes on the far side of the Earth.
      const hidden = globe && angleBetween(pin, [center.lng, center.lat]) > 82;
      const p = m.project(pin);
      const [x0, y0, x1, y1] = shapeBBox(s);
      const a = m.project([x0, y1]), b = m.project([x1, y0]);
      const size = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      const pinNow = isLive ? p : m.project(pinPoint(s));
      return { s, p, size, hidden, top: Math.min(a.y, b.y) + (p.y - pinNow.y) };
    })
    .filter((i) => !i.hidden);

  const inView = (p: { x: number; y: number }) => p.x >= view.left && p.x <= view.right && p.y >= view.top && p.y <= view.bottom;
  // With markers off, only the selected shape (and one being moved) keeps its pin: it's the handle.
  const hasPin = (id: string) => showMarkers || id === selectedId || id === live.id;

  // Name tags: the selected shape first, then the rest; in "auto" mode skip tags that would overlap.
  const placed: { x0: number; y0: number; x1: number; y1: number }[] = [];
  const order = [...items].sort((a, b) => Number(b.s.id === selectedId) - Number(a.s.id === selectedId));
  const showTag = new Set<string>();
  for (const it of order) {
    if (labels === "off" || !inView(it.p) || !hasPin(it.s.id)) continue;
    const w = Math.min(160, it.s.name.length * 7 + 16);
    const r = { x0: it.p.x - w / 2, y0: it.p.y + 18, x1: it.p.x + w / 2, y1: it.p.y + 40 };
    if (labels === "auto" && placed.some((q) => r.x0 < q.x1 && r.x1 > q.x0 && r.y0 < q.y1 && r.y1 > q.y0)) continue;
    placed.push(r);
    showTag.add(it.s.id);
  }

  const sel = items.find((i) => i.s.id === selectedId && inView(i.p));

  // Off-screen shapes get a portal on the edge, pointing at them. Shapes in the same direction
  // would share a spot (only the top one could be tapped), so later ones step along the edge.
  const spots = new Map<string, Spot>();
  if (mode === "browse") {
    const placedSpots: Spot[] = [];
    for (const it of items) {
      if (inView(it.p)) continue;
      const spot = portalSpot(it.p, view, obstacles);
      const free = (x: number, y: number) => !placedSpots.some((o) => Math.hypot(o.x - x, o.y - y) < PORTAL_GAP);
      const { box } = spot;
      for (let k = 1; k <= 8 && !free(spot.x, spot.y); k++) {
        const d = k * PORTAL_GAP;
        const options: [number, number][] = spot.onSide ? [[spot.x, spot.y + d], [spot.x, spot.y - d]] : [[spot.x + d, spot.y], [spot.x - d, spot.y]];
        const ok = options.find(([x, y]) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom && free(x, y));
        if (ok) [spot.x, spot.y] = ok;
      }
      placedSpots.push(spot);
      spots.set(it.s.id, spot);
    }
  }

  // While a shape is being moved or rotated, draw it here, in step with its pin.
  const dragLocal = live.id ? getDragLocal() : null;
  const dragShape = live.id ? shapes.find((x) => x.id === live.id) : undefined;
  let dragPath = "";
  if (dragLocal && dragShape) {
    const g = place(dragLocal, live.anchor, live.rotation, live.scale);
    const polys = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
    dragPath = polys
      .flatMap((poly) => poly)
      .map((ring) => "M" + ring.map((pt) => {
        const q = m.project(pt as [number, number]);
        return `${q.x.toFixed(1)},${q.y.toFixed(1)}`;
      }).join("L") + "Z")
      .join("");
  }
  // Drawn like the WebGL shape in its state: selected, or hovered when an unselected shape is dragged by its pin.
  const dragPaint = shapePaint(live.id === selectedId ? "selected" : "hovered", { darkMap, satellite: basemap === "satellite", fillOpacity: FILL_OPACITY[fill] });

  return (
    <div className="overlays" onWheel={forwardWheel} aria-hidden={mode !== "browse" ? true : undefined}>
      {dragPath && dragShape && (
        <svg className="drag-shape" width={W} height={H} aria-hidden="true" style={{ ["--c" as string]: shapeColor(dragShape.slot, darkMap) }}>
          {/* A picture inside moves along on the map underneath: only its tint goes on top. */}
          <path d={dragPath} className="drag-shape__fill" fillOpacity={hasPicture(dragShape.id) ? (insideShown(dragShape) === "map" ? PICTURE_TINT : 0) : dragPaint.fillOpacity} />
          {dragPaint.casingWidth > 0 && <path d={dragPath} className="drag-shape__line" style={{ stroke: dragPaint.casingColor }} strokeWidth={dragPaint.casingWidth} strokeOpacity={dragPaint.casingOpacity} />}
          <path d={dragPath} className="drag-shape__line" strokeWidth={dragPaint.lineWidth} />
        </svg>
      )}
      {items.map(({ s, p }) => {
        const selected = s.id === selectedId;
        const color = shapeColor(s.slot, darkMap);
        if (!inView(p)) {
          const spot = spots.get(s.id);
          return spot ? <Portal key={s.id} s={s} spot={spot} color={color} /> : null;
        }
        if (!hasPin(s.id)) return null;
        return (
          <div key={s.id} className={`pin-wrap${selected ? " is-selected" : ""}`} style={{ transform: `translate(${p.x}px, ${p.y}px)`, ["--c" as string]: color }}>
            <button
              type="button"
              className="pin"
              aria-label={selected ? `Move ${s.name}. Drag, or use the arrow keys.` : `Select ${s.name}`}
              onPointerEnter={(e) => e.pointerType === "mouse" && setPinHover(s.id)}
              onPointerLeave={(e) => e.pointerType === "mouse" && setPinHover(null)}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.preventDefault();
                startMove(s.id, e.clientX, e.clientY, () => openShape(s.id));
              }}
            >
              <ShapeIcon icon={s.icon} size={selected ? 18 : 14} strokeWidth={2.4} />
            </button>
            {showTag.has(s.id) && <span className="pin-tag" translate="no">{s.name}</span>}
          </div>
        );
      })}
      {sel && mode === "browse" && (() => {
        const big = sel.size > Math.min(W, H) * 0.7;
        const hy = big ? sel.p.y - 70 : Math.max(view.top + 20, sel.top - 30);
        const handleY = Math.min(hy, sel.p.y - 50);
        return (
          <>
            <svg className="rot-tether" style={{ left: 0, top: 0, width: W, height: H }} aria-hidden="true">
              <line x1={sel.p.x} y1={sel.p.y - 22} x2={sel.p.x} y2={handleY + 14} />
            </svg>
            <button
              type="button"
              className="rot-handle"
              style={{ transform: `translate(${sel.p.x}px, ${handleY}px)` }}
              aria-label={`Rotate ${sel.s.name}. Drag around the pin; hold Shift to snap.`}
              onPointerDown={(e) => {
                e.preventDefault();
                startRotate(sel.s.id, e.clientX, e.clientY);
              }}
            >
              <RotateCw size={14} />
            </button>
            {showToolbar && live.id === null && <Toolbar s={sel.s} x={sel.p.x} y={handleY - 22} />}
            {!seenDragHint && live.id === null && (
              <div className="drag-hint" style={{ left: sel.p.x, top: sel.p.y + 46 }}>
                Drag the pin to move it anywhere. It stays true to size!
              </div>
            )}
          </>
        );
      })()}
    </div>
  );
}

function Toolbar({ s, x, y }: { s: Shape; x: number; y: number }) {
  return (
    <div className="float-toolbar" style={{ left: x, top: y }} role="toolbar" aria-label={`${s.name} actions`}>
      <span className="float-toolbar__name" translate="no">{s.name}</span>
      <button type="button" aria-label="Rotate left 15°" onClick={() => rotateBy(s.id, -15)}><RotateCcw size={15} /></button>
      <button type="button" aria-label="Rotate right 15°" onClick={() => rotateBy(s.id, 15)}><RotateCw size={15} /></button>
      <button type="button" aria-label="Duplicate" onClick={() => duplicateShape(s.id)}><Copy size={15} /></button>
      <button type="button" aria-label="Delete" className="danger" onClick={() => deleteShape(s.id)}><Trash2 size={15} /></button>
      <button type="button" aria-label="Details" onClick={() => useUI.getState().go({ name: "detail", id: s.id })}><PanelLeftOpen size={15} /></button>
    </div>
  );
}

interface Box { left: number; top: number; right: number; bottom: number }

const UI_SELECTORS = ".dock, .ctl-top, .ctl-right";

function visibleArea(container: HTMLElement, W: number, H: number, pad: Box): { view: Box; obstacles: Box[] } {
  const c = container.getBoundingClientRect();
  const view: Box = { left: 0, top: pad.top, right: W, bottom: H - pad.bottom };
  const obstacles: Box[] = [];
  for (const el of document.querySelectorAll<HTMLElement>(UI_SELECTORS)) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const b = { left: r.left - c.left, top: r.top - c.top, right: r.right - c.left, bottom: r.bottom - c.top };
    // A panel down most of one side moves that edge in.
    if (b.bottom - b.top > H * 0.6 && b.left <= 1) view.left = Math.max(view.left, b.right);
    else if (b.bottom - b.top > H * 0.6 && b.right >= W - 1) view.right = Math.min(view.right, b.left);
    else obstacles.push(b);
  }
  return { view, obstacles };
}

/** Portals closer than this would overlap (they're 38px, with a bigger touch area on phones). */
const PORTAL_GAP = 46;

interface Spot { x: number; y: number; angle: number; onSide: boolean; box: Box }

/** Where a portal goes: toward the shape from the middle of the visible map, just inside its edge. */
function portalSpot(p: { x: number; y: number }, view: Box, obstacles: Box[]): Spot {
  const M = 28;
  const box = { left: view.left + M, top: view.top + M, right: view.right - M, bottom: view.bottom - M };
  const cx = (box.left + box.right) / 2, cy = (box.top + box.bottom) / 2;
  const dx = p.x - cx, dy = p.y - cy;
  const t = Math.min(Math.abs((box.right - cx) / (dx || 1e-9)), Math.abs((box.bottom - cy) / (dy || 1e-9)));
  let x = cx + dx * t, y = cy + dy * t;
  // Slide along the edge past any control in the way.
  const onSide = Math.abs(x - box.left) < 1 || Math.abs(x - box.right) < 1;
  for (let pass = 0; pass < 3; pass++) {
    const hit = obstacles.find((o) => x > o.left - 24 && x < o.right + 24 && y > o.top - 24 && y < o.bottom + 24);
    if (!hit) break;
    if (onSide) {
      const up = hit.top - 24, down = hit.bottom + 24;
      y = (Math.abs(y - up) < Math.abs(y - down) && up > box.top) || down > box.bottom ? up : down;
    } else {
      const l = hit.left - 24, r = hit.right + 24;
      x = (Math.abs(x - l) < Math.abs(x - r) && l > box.left) || r > box.right ? l : r;
    }
  }
  return { x, y, angle: (Math.atan2(dy, dx) * 180) / Math.PI, onSide, box };
}

function Portal({ s, spot, color }: { s: Shape; spot: Spot; color: string }) {
  const { x, y, angle } = spot;
  return (
    <button
      type="button"
      className="portal"
      style={{ transform: `translate(${x}px, ${y}px)`, ["--c" as string]: color }}
      title={`${s.name}: off screen. Click to go there.`}
      aria-label={`Go to ${s.name}`}
      onClick={() => {
        // Open the page first, so the flight lands in the part of the map its panel leaves visible.
        useShapes.getState().select(s.id);
        useUI.getState().go({ name: "detail", id: s.id });
        flyToPoint(pinPoint(s));
      }}
    >
      <span className="portal__arrow" style={{ transform: `rotate(${angle}deg)` }} />
      <ShapeIcon icon={s.icon} size={15} strokeWidth={2.4} />
    </button>
  );
}
