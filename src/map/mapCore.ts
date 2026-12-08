/**
 * MapLibre setup and the layers that draw shapes. React components reach the
 * map through getMap(); geometry for every shape is pushed with syncShapes().
 */
import * as maplibregl from "maplibre-gl";
import type { StyleSpecification, GeoJSONSource } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { BASEMAPS, SATELLITE_ATTRIBUTION, SATELLITE_TILES } from "../config";
import { shapeColor } from "./palette";
import { insideShown, placedGeometry, type Shape } from "../state/shapes";
import type { AreaGeometry, LngLat } from "../geo/geometry";

maplibregl.setWorkerUrl(workerUrl);

let map: maplibregl.Map | null = null;
export const getMap = () => map;
export const setMapInstance = (m: maplibregl.Map | null) => {
  map = m;
  paddedYet = false;
  if (import.meta.env.DEV) (window as unknown as { __soaMap: unknown }).__soaMap = m;
};

// ---------- styles ----------
const styleCache = new Map<string, StyleSpecification>();
async function fetchStyle(url: string): Promise<StyleSpecification> {
  if (!styleCache.has(url)) styleCache.set(url, await (await fetch(url)).json());
  return structuredClone(styleCache.get(url)!);
}

/**
 * Flat buildings only: 3D extrusions would hide shape outlines behind them.
 * Styles like Liberty stop drawing flat buildings where the 3D layer takes over
 * (zoom 14), so once that layer is gone the flat one has to keep going.
 */
function flatten(style: StyleSpecification): StyleSpecification {
  const hadExtrusions = style.layers.some((l) => l.type === "fill-extrusion");
  style.layers = style.layers.filter((l) => l.type !== "fill-extrusion");
  if (hadExtrusions) for (const l of style.layers) if (l.type === "fill" && l.id.includes("building")) delete l.maxzoom;
  return style;
}

export async function buildStyle(basemap: "map" | "satellite", dark: boolean): Promise<StyleSpecification> {
  if (basemap === "map") return flatten(await fetchStyle(dark ? BASEMAPS.dark : BASEMAPS.light));
  // Satellite with labels: imagery under the street map's label and road-name layers.
  const base = await fetchStyle(BASEMAPS.light);
  const labelLayers = base.layers.filter((l) => l.type === "symbol");
  labelLayers.forEach((l) => {
    if (l.type === "symbol") l.paint = { ...(l.paint || {}), "text-color": "#ffffff", "text-halo-color": "rgba(0,0,0,0.75)", "text-halo-width": 1.4 };
  });
  return {
    ...base,
    sources: { ...base.sources, satellite: { type: "raster", tiles: [SATELLITE_TILES], tileSize: 256, maxzoom: 19, attribution: SATELLITE_ATTRIBUTION } },
    layers: [
      { id: "satellite", type: "raster", source: "satellite", paint: { "raster-saturation": -0.2, "raster-brightness-max": 0.92 } },
      ...labelLayers,
    ],
  };
}

// ---------- shape layers ----------
const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

export interface LayerLook {
  darkMap: boolean;
  satellite: boolean;
  fillOpacity: number;
}

/**
 * Where shapes go in the layer stack: above every area and line layer of the
 * basemap (land, buildings, roads), but under the block of text labels at the
 * top, so place names stay readable. Some styles put a few symbol layers (like
 * one-way arrows) early on, so "the first symbol layer" is not the right spot.
 */
function firstSymbolLayer(m: maplibregl.Map) {
  const layers = m.getStyle().layers.filter((l) => !l.id.startsWith("soa-"));
  let lastShape = -1;
  layers.forEach((l, i) => {
    if (l.type !== "symbol") lastShape = i;
  });
  return layers[lastShape + 1]?.id;
}

export type ShapeState = "resting" | "hovered" | "selected";

/** How a shape is drawn in each state. The WebGL layers and the drag overlay both use this. */
export function shapePaint(state: ShapeState, look: LayerLook) {
  const selected = state === "selected";
  return {
    fillOpacity: selected ? look.fillOpacity + 0.1 : look.fillOpacity,
    casingColor: look.satellite ? "rgba(16,20,24,0.75)" : look.darkMap ? "#0c0c0c" : "#ffffff",
    casingWidth: selected ? 7 : look.satellite ? 4.5 : 0,
    casingOpacity: selected ? 0.9 : look.satellite ? 1 : 0,
    lineWidth: selected ? 3.5 : state === "hovered" ? 3.2 : look.satellite ? 2.5 : 2,
  };
}

/** Opacity of the shape-colored wash over a map-style picture inside a shape. */
export const PICTURE_TINT = 0.16;

/** Layers that draw shapes, for removing them when their look changes. */
export const SHAPE_LAYERS = ["soa-fill", "soa-casing", "soa-line", "soa-pic-tint", "soa-pic-casing", "soa-pic-line", "soa-preview-fill", "soa-preview-line", "soa-draw-fill", "soa-draw-line", "soa-draw-pts"];

export function ensureLayers(m: maplibregl.Map, look: LayerLook) {
  for (const id of ["soa-shapes", "soa-preview", "soa-draw"]) {
    if (!m.getSource(id)) m.addSource(id, { type: "geojson", data: EMPTY, tolerance: 0.375, promoteId: "id" });
  }
  const before = firstSymbolLayer(m);
  const paint = { selected: shapePaint("selected", look), hovered: shapePaint("hovered", look), resting: shapePaint("resting", look) };
  const byState = (key: "fillOpacity" | "casingWidth" | "casingOpacity" | "lineWidth"): maplibregl.ExpressionSpecification =>
    ["case", ["get", "selected"], paint.selected[key], ["boolean", ["feature-state", "hover"], false], paint.hovered[key], paint.resting[key]];
  // See hideShape().
  const unlessHidden = (opacity: number | maplibregl.ExpressionSpecification): maplibregl.ExpressionSpecification =>
    ["case", ["boolean", ["feature-state", "hidden"], false], 0, opacity];
  const add = (layer: maplibregl.AddLayerObject, beforeId?: string) => {
    if (!m.getLayer(layer.id)) m.addLayer(layer, beforeId);
  };
  add({ id: "soa-fill", type: "fill", source: "soa-shapes", paint: { "fill-color": ["get", "color"], "fill-opacity": unlessHidden(byState("fillOpacity")) } }, before);
  add({ id: "soa-casing", type: "line", source: "soa-shapes", paint: { "line-color": paint.resting.casingColor, "line-width": byState("casingWidth"), "line-opacity": unlessHidden(byState("casingOpacity")) }, layout: { "line-join": "round" } }, before);
  add({ id: "soa-line", type: "line", source: "soa-shapes", paint: { "line-color": ["get", "color"], "line-width": byState("lineWidth"), "line-opacity": unlessHidden(1) }, layout: { "line-join": "round" } }, before);
  if (hiddenId && m.getSource("soa-shapes")) m.setFeatureState({ source: "soa-shapes", id: hiddenId }, { hidden: true });
  // Shapes with a picture of the real place inside (see contents.ts). The pictures sit above the
  // basemap's labels, so a park moved onto a city isn't covered in that city's street names; these
  // draw the outline again on top of them, and a light tint over map-style pictures so the moved
  // place stands apart from the real map around it.
  const pictured = (look: "satellite" | "map" | null): maplibregl.FilterSpecification => (look ? ["==", ["get", "pic"], look] : ["!=", ["get", "pic"], ""]);
  add({ id: "soa-pic-tint", type: "fill", source: "soa-shapes", filter: pictured("map"), paint: { "fill-color": ["get", "color"], "fill-opacity": unlessHidden(PICTURE_TINT) } });
  add({ id: "soa-pic-casing", type: "line", source: "soa-shapes", filter: pictured(null), paint: { "line-color": paint.resting.casingColor, "line-width": byState("casingWidth"), "line-opacity": unlessHidden(byState("casingOpacity")) }, layout: { "line-join": "round" } });
  add({ id: "soa-pic-line", type: "line", source: "soa-shapes", filter: pictured(null), paint: { "line-color": ["get", "color"], "line-width": byState("lineWidth"), "line-opacity": unlessHidden(1) }, layout: { "line-join": "round" } });
  add({ id: "soa-preview-fill", type: "fill", source: "soa-preview", paint: { "fill-color": look.darkMap ? "#e8ebef" : "#1b2026", "fill-opacity": 0.1 } });
  add({ id: "soa-preview-line", type: "line", source: "soa-preview", paint: { "line-color": look.darkMap ? "#e8ebef" : "#1b2026", "line-width": 2.5, "line-dasharray": [2, 1.5] } });
  add({ id: "soa-draw-fill", type: "fill", source: "soa-draw", filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": "#888", "fill-opacity": 0.12 } });
  add({ id: "soa-draw-line", type: "line", source: "soa-draw", paint: { "line-color": look.darkMap ? "#e8ebef" : "#1b2026", "line-width": 2.5 } });
  add({ id: "soa-draw-pts", type: "circle", source: "soa-draw", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 6, "circle-color": look.darkMap ? "#e8ebef" : "#1b2026", "circle-stroke-color": look.darkMap ? "#1b2026" : "#fff", "circle-stroke-width": 2 } });
}

function feature(s: Shape, geom: AreaGeometry, selected: boolean, darkMap: boolean): GeoJSON.Feature {
  return { type: "Feature", id: undefined, geometry: geom as GeoJSON.Geometry, properties: { id: s.id, color: shapeColor(s.slot, darkMap), selected, pic: insideShown(s) ?? "" } };
}

export function syncShapes(shapes: Shape[], selectedId: string | null, darkMap: boolean) {
  const m = map;
  if (!m || !m.getSource("soa-shapes")) return;
  // Selected shape last so it draws on top.
  const ordered = [...shapes].sort((a, b) => Number(a.id === selectedId) - Number(b.id === selectedId));
  (m.getSource("soa-shapes") as GeoJSONSource).setData({ type: "FeatureCollection", features: ordered.map((s) => feature(s, placedGeometry(s), s.id === selectedId, darkMap)) });
}

/**
 * Hides a shape in the WebGL layers (opacity 0) while the overlay draws it during a gesture.
 * The two have to swap in the same frame, or for a moment the fill is drawn twice (darker) or
 * not at all. Feature state takes effect on the map's next frame; new data or a layer filter
 * goes through MapLibre's worker first and can take a few frames.
 */
let hiddenId: string | null = null;

export function hideShape(id: string | null) {
  const src = map?.getSource("soa-shapes") ? "soa-shapes" : null;
  if (src && hiddenId) map!.setFeatureState({ source: src, id: hiddenId }, { hidden: false });
  hiddenId = id;
  if (src && id) map!.setFeatureState({ source: src, id }, { hidden: true });
}

export function setPreview(geom: AreaGeometry | null) {
  (map?.getSource("soa-preview") as GeoJSONSource | undefined)?.setData(geom ? { type: "Feature", geometry: geom as GeoJSON.Geometry, properties: {} } : EMPTY);
}

export function setDrawData(fc: GeoJSON.FeatureCollection | null) {
  (map?.getSource("soa-draw") as GeoJSONSource | undefined)?.setData(fc || EMPTY);
}

/** The center of the part of the map not covered by panels (MapLibre padding does the work). */
export function visibleCenter(): LngLat {
  const c = map!.getCenter();
  return [c.lng, c.lat];
}

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function fitGeometry(geom: AreaGeometry, opts: { maxZoom?: number; animate?: boolean } = {}) {
  if (!map) return;
  const polys = geom.type === "Polygon" ? [geom.coordinates] : geom.coordinates;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of polys)
    for (const [x, y] of p[0]) {
      minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
    }
  settlePadding();
  map.fitBounds([[minX, minY], [maxX, maxY]], { padding: 60, maxZoom: opts.maxZoom ?? 18, animate: opts.animate !== false && !reducedMotion(), duration: 900 });
}

/** Fly to a point, keeping the zoom, so it lands in the middle of the uncovered map. */
export function flyToPoint(center: LngLat) {
  if (!map) return;
  settlePadding();
  map.flyTo({ center, animate: !reducedMotion() });
}

/** Pan just enough that a point sits inside the uncovered part of the map, with some room around it. */
export function panIntoView(ll: LngLat, margin = 56) {
  if (!map) return;
  settlePadding();
  const p = map.project(ll);
  const pad = getPad();
  const c = map.getCanvas();
  const left = pad.left + margin, right = c.clientWidth - pad.right - margin;
  const top = pad.top + margin, bottom = c.clientHeight - pad.bottom - margin;
  const dx = right < left ? 0 : p.x < left ? p.x - left : p.x > right ? p.x - right : 0;
  const dy = bottom < top ? 0 : p.y < top ? p.y - top : p.y > bottom ? p.y - bottom : 0;
  if (dx || dy) map.panBy([dx, dy], { animate: !reducedMotion(), duration: 350 });
}

/**
 * Zoom around the visible center so a shape this size is easy to see: used for previews, which
 * sit in the middle of the view. Leaves the zoom alone when the shape is already a sensible size.
 */
export function zoomToSuit(geom: AreaGeometry) {
  if (!map) return;
  const polys = geom.type === "Polygon" ? [geom.coordinates] : geom.coordinates;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const poly of polys)
    for (const pt of poly[0]) {
      const q = map.project(pt as [number, number]);
      minX = Math.min(minX, q.x); minY = Math.min(minY, q.y); maxX = Math.max(maxX, q.x); maxY = Math.max(maxY, q.y);
    }
  const size = Math.max(maxX - minX, maxY - minY);
  const pad = getPad();
  const c = map.getCanvas();
  const avail = Math.min(c.clientWidth - pad.left - pad.right, c.clientHeight - pad.top - pad.bottom);
  if (!(size > 0) || avail <= 0 || (size >= 28 && size <= avail * 0.9)) return;
  const zoom = Math.max(1, Math.min(19, map.getZoom() + Math.log2((avail * 0.45) / size)));
  map.easeTo({ zoom, animate: !reducedMotion(), duration: 500 });
}

// ---------- the last view, for the next visit ----------
const VIEW_KEY = "soa-view";

/** Remember where the map was, so a returning visit opens on the shapes rather than the whole world. */
export function rememberView() {
  if (!map) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  map.on("moveend", () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!map) return;
      const c = map.getCenter();
      try {
        localStorage.setItem(VIEW_KEY, JSON.stringify({ c: [+c.lng.toFixed(5), +c.lat.toFixed(5)], z: +map.getZoom().toFixed(2) }));
      } catch {
        /* storage unavailable */
      }
    }, 500);
  });
}

/** Go back to the remembered view. Returns false when there isn't one. */
export function restoreView(): boolean {
  if (!map) return false;
  try {
    const v = JSON.parse(localStorage.getItem(VIEW_KEY) || "null") as { c?: [number, number]; z?: number } | null;
    if (!v?.c || typeof v.z !== "number" || !v.c.every(Number.isFinite)) return false;
    settlePadding();
    map.jumpTo({ center: v.c, zoom: v.z });
    return true;
  } catch {
    return false;
  }
}

// ---------- padding: how much of the map the panels cover ----------
export interface Pad { left: number; top: number; right: number; bottom: number }

/** Current map padding with every side defined. */
export function getPad(): Pad {
  const p: Partial<maplibregl.PaddingOptions> = map?.getPadding() ?? {};
  return { left: p.left ?? 0, top: p.top ?? 0, right: p.right ?? 0, bottom: p.bottom ?? 0 };
}

const samePad = (a: Pad, b: Pad) => Math.abs(a.left - b.left) < 0.5 && Math.abs(a.top - b.top) < 0.5 && Math.abs(a.right - b.right) < 0.5 && Math.abs(a.bottom - b.bottom) < 0.5;

let wantedPad: Pad | null = null;
let waitingForCamera = false;
/** The first padding frames the starting view (its center goes in the middle of the uncovered map). */
let paddedYet = false;

/**
 * Change how much of the map the panels cover without moving anything on screen: whatever is in
 * the middle of the newly uncovered part becomes the map's center. (MapLibre's setPadding keeps
 * the center coordinate instead, so the map jumps by half the change, and it cancels any camera
 * animation, so a sheet growing as a page opens would stop the map flying to a new shape.)
 * While the camera is animating, the change waits for it to finish.
 */
export function setMapPadding(pad: Pad) {
  if (!map) return;
  wantedPad = pad;
  if (samePad(getPad(), pad)) return;
  if (!paddedYet) {
    paddedYet = true;
    map.jumpTo({ padding: pad });
    return;
  }
  if (map.isMoving()) {
    if (!waitingForCamera) {
      waitingForCamera = true;
      map.once("moveend", () => {
        waitingForCamera = false;
        if (wantedPad) setMapPadding(wantedPad);
      });
    }
    return;
  }
  const c = map.getCanvas();
  const x = pad.left + (c.clientWidth - pad.left - pad.right) / 2;
  const y = pad.top + (c.clientHeight - pad.top - pad.bottom) / 2;
  map.jumpTo({ center: map.unproject([x, y]), padding: pad });
}

/** Where the panels will be for the page that's open now (set by the UI shell). */
let paddingTarget: (() => Pad) | null = null;
export function setPaddingSource(fn: (() => Pad) | null) {
  paddingTarget = fn;
}

/**
 * Before moving the camera, cover the map the way the page that's opening will, so the move
 * lands in the part of the map that stays visible (the sheet only catches up after React renders).
 */
export function settlePadding() {
  if (!map || !paddingTarget) return;
  if (map.isMoving()) map.stop();
  setMapPadding(paddingTarget());
}
