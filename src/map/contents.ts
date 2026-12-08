/**
 * Pictures of the real place inside shapes, wherever they're moved.
 *
 * The place is drawn once where it really is, by a hidden MapLibre map (satellite, or the street
 * map without labels), and the picture is cut to the outline. It's laid on the main map as an
 * image whose four corners are moved with the same true-size placement as the outline (place()),
 * so it follows the shape's position, rotation, scale and mirroring.
 *
 * Pictures sit above the basemap's labels (the outline is drawn again above them, see
 * ensureLayers), so a park moved onto a city isn't covered in that city's street names.
 */
import * as maplibregl from "maplibre-gl";
import type { ImageSource } from "maplibre-gl";
import { buildStyle, getMap } from "./mapCore";
import { SATELLITE_ATTRIBUTION } from "../config";
import { useLive } from "./interaction";
import { localFromMeters, place, toLocal, type AreaGeometry, type LngLat, type LocalShape } from "../geo/geometry";
import { insideShown, type Inside, type Shape } from "../state/shapes";

/** Longest side of a picture, in pixels. 2048 keeps a 50 km² place at about 3–4 m a pixel. */
const MAX_PX = 2048;
/** How many shapes show a picture at once: each takes 10–16 MB of graphics memory. */
const MAX_PICTURES = 6;
const LAYER = "soa-inside-";

interface Picture {
  canvas: HTMLCanvasElement;
  /** Picture corners (top left, top right, bottom right, bottom left) in the shape's local frame, unmirrored. */
  corners: LocalShape;
}

/** Where the place really is. */
function realGeometry(s: Shape): AreaGeometry | null {
  if (s.geometry) return s.geometry;
  if (s.source.kind === "drawn") return place(localFromMeters(s.source.meters), s.origin);
  return null;
}

// ---------- drawing a picture ----------
const mercX = (lng: number) => (lng + 180) / 360;
const mercY = (lat: number) => {
  const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
};
const unMercY = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;

async function drawPicture(s: Shape, look: Inside, dark: boolean): Promise<Picture | null> {
  const geom = realGeometry(s);
  if (!geom) return null;
  const polys = geom.type === "Polygon" ? [geom.coordinates] : geom.coordinates;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of polys)
    for (const [lng, lat] of p[0]) {
      minX = Math.min(minX, mercX(lng)); maxX = Math.max(maxX, mercX(lng));
      minY = Math.min(minY, mercY(lat)); maxY = Math.max(maxY, mercY(lat));
    }
  // The highest zoom (up to 19, where imagery runs out) at which the outline fits.
  const PAD = 4;
  const zoom = Math.min(19, Math.log2((MAX_PX - 2 * PAD) / (512 * Math.max(maxX - minX, maxY - minY, 1e-9))));
  const scale = 512 * 2 ** zoom;
  const W = Math.ceil((maxX - minX) * scale) + 2 * PAD;
  const H = Math.ceil((maxY - minY) * scale) + 2 * PAD;
  const center: LngLat = [((minX + maxX) / 2) * 360 - 180, unMercY((minY + maxY) / 2)];

  const style = await buildStyle(look === "satellite" ? "satellite" : "map", dark);
  // No labels: they'd turn, flip and grow along with the picture.
  style.layers = style.layers.filter((l) => l.type !== "symbol");

  const host = document.createElement("div");
  host.style.cssText = `position:fixed;left:${-W - 100}px;top:0;width:${W}px;height:${H}px;pointer-events:none;visibility:hidden`;
  document.body.appendChild(host);
  const hidden = new maplibregl.Map({
    container: host,
    style,
    center,
    zoom,
    interactive: false,
    attributionControl: false,
    pixelRatio: 1,
    fadeDuration: 0,
    canvasContextAttributes: { preserveDrawingBuffer: true },
  });
  hidden.on("styleimagemissing", (e) => {
    if (!hidden.hasImage(e.id)) hidden.addImage(e.id, { width: 1, height: 1, data: new Uint8Array(4) });
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("timed out")), 30000);
      hidden.once("idle", () => {
        clearTimeout(timer);
        resolve();
      });
    });
    const out = document.createElement("canvas");
    out.width = W;
    out.height = H;
    const ctx = out.getContext("2d")!;
    // One polygon at a time: holes cut out of their own polygon, but a polygon nested inside
    // another (a separate piece of the same place) stays filled.
    for (const p of polys) {
      ctx.save();
      ctx.beginPath();
      for (const ring of p) {
        ring.forEach(([lng, lat], i) => {
          const q = hidden.project([lng, lat]);
          if (i) ctx.lineTo(q.x, q.y);
          else ctx.moveTo(q.x, q.y);
        });
        ctx.closePath();
      }
      ctx.clip("evenodd");
      ctx.drawImage(hidden.getCanvas(), 0, 0, W, H);
      ctx.restore();
    }
    const corner = (x: number, y: number): LngLat => {
      const ll = hidden.unproject([x, y]);
      return [ll.lng, ll.lat];
    };
    const ring = [corner(0, 0), corner(W, 0), corner(W, H), corner(0, H), corner(0, 0)];
    return { canvas: out, corners: toLocal({ type: "Polygon", coordinates: [ring] }, s.origin) };
  } finally {
    hidden.remove();
    host.remove();
  }
}

/** Pictures by place and look, shared by copies of the same place. Failed ones are dropped so they can be tried again. */
const pictures = new Map<string, Promise<Picture | null>>();
const ready = new Map<string, Picture>();

const pictureKey = (s: Shape, look: Inside, dark: boolean) =>
  `${look}${look === "map" && dark ? ":dark" : ""}:${s.source.kind === "osm" ? s.source.key : s.id}:${s.origin.join(",")}`;

function requestPicture(s: Shape, look: Inside, dark: boolean, key: string) {
  if (pictures.has(key)) return;
  const job = drawPicture(s, look, dark)
    .then((p) => {
      if (p) ready.set(key, p);
      return p;
    })
    .catch((err) => {
      console.warn(`Couldn't draw the inside of ${s.name}:`, err);
      pictures.delete(key);
      return null;
    })
    .finally(() => syncContents(wanted.shapes, wanted.selectedId, wanted.dark));
  pictures.set(key, job);
}

// ---------- placing pictures ----------
type Corners = [[number, number], [number, number], [number, number], [number, number]];

function cornersAt(pic: Picture, s: Shape, anchor: LngLat, rotation: number, scale: number): Corners {
  const local = s.mirrored
    ? pic.corners.map((poly) => poly.map((r) => r.map((v, i) => (i % 3 === 0 ? -v : v))))
    : pic.corners;
  const g = place(local, anchor, rotation, scale);
  const ring = (g.type === "Polygon" ? g.coordinates : g.coordinates[0])[0];
  return [ring[0], ring[1], ring[2], ring[3]];
}

/** Image sources have no credit in the style spec, but the map's credit line reads any source's `attribution`. */
const credit = (src: ImageSource, look: Inside) => {
  (src as { attribution?: string }).attribution = look === "satellite" ? SATELLITE_ATTRIBUTION : undefined;
};

let wanted: { shapes: Shape[]; selectedId: string | null; dark: boolean } = { shapes: [], selectedId: null, dark: false };
/** Shape id -> the picture key it shows now. */
const shown = new Map<string, string>();

/** Whether a shape has its picture on the map now (the drag overlay leaves its fill out). */
export const hasPicture = (id: string) => shown.has(id);

/** Show, move or remove pictures to match the shapes. Cheap to call on every change. */
export function syncContents(shapes: Shape[], selectedId: string | null, dark: boolean) {
  wanted = { shapes, selectedId, dark };
  const m = getMap();
  // Not isStyleLoaded(): that's false while tiles load, which is right after a shape moves.
  if (!m || !m.getLayer("soa-pic-tint")) return;
  // The selected shape last, so its picture is on top, as its outline is.
  const want = shapes
    .filter((s) => insideShown(s))
    .sort((a, b) => Number(a.id === selectedId) - Number(b.id === selectedId))
    .slice(-MAX_PICTURES);
  const keep = new Set(want.map((s) => s.id));
  for (const l of m.getStyle().layers) {
    if (!l.id.startsWith(LAYER) || !m.getSource(l.id)) continue;
    const id = l.id.slice(LAYER.length);
    if (!keep.has(id)) {
      m.removeLayer(l.id);
      m.removeSource(l.id);
      shown.delete(id);
    }
  }
  // A new style starts without our layers: forget what was shown on the old one.
  for (const id of [...shown.keys()]) if (!m.getSource(LAYER + id)) shown.delete(id);
  for (const s of want) {
    const look = insideShown(s)!;
    const key = pictureKey(s, look, dark);
    const pic = ready.get(key);
    if (!pic) {
      requestPicture(s, look, dark, key);
      continue;
    }
    const id = LAYER + s.id;
    const coordinates = cornersAt(pic, s, s.anchor, s.rotation, s.scale);
    const src = m.getSource(id) as ImageSource | undefined;
    if (!src) {
      m.addSource(id, { type: "image", coordinates });
      const added = m.getSource(id) as ImageSource;
      // Bilinear: the four corners don't quite make a rectangle once the shape moves north or south.
      added.setWarp("flat");
      // Credit the imagery even when the basemap isn't satellite.
      credit(added, look);
      added.updateImage({ image: pic.canvas, coordinates });
      m.addLayer({ id, type: "raster", source: id, paint: { "raster-fade-duration": 0, "raster-resampling": "linear" } }, "soa-pic-tint");
    } else if (shown.get(s.id) !== key) {
      credit(src, look);
      src.updateImage({ image: pic.canvas, coordinates });
    } else {
      src.setCoordinates(coordinates);
    }
    m.moveLayer(id, "soa-pic-tint");
    shown.set(s.id, key);
  }
}

/** While a shape is moved or rotated, move its picture along every frame. */
useLive.subscribe((live) => {
  const m = getMap();
  if (!m || !live.id || (live.kind !== "move" && live.kind !== "rotate")) return;
  const src = m.getSource(LAYER + live.id) as ImageSource | undefined;
  const s = wanted.shapes.find((x) => x.id === live.id);
  const pic = s && ready.get(shown.get(s.id) ?? "");
  if (src && s && pic) src.setCoordinates(cornersAt(pic, s, live.anchor, live.rotation, live.scale));
});
