import { useEffect, useRef, useState } from "react";
import { Crosshair, Loader2, Plus, RefreshCw, MousePointerClick } from "lucide-react";
import type * as maplibregl from "maplibre-gl";
import { useUI } from "../../state/ui";
import { getMap, getMapLibre, setPreview, visibleCenter, fitGeometry } from "../../map/mapCore";
import { mapClickHandler } from "../../map/modeHandlers";
import { whatsHere, fetchOutline, ServiceError, type PlaceResult, type Outline } from "../../geo/services";
import { formatArea } from "../../geo/format";
import { Literal } from "../Literal";
import { geometryArea } from "../../geo/geometry";
import { useSettings } from "../../state/settings";
import { addPlace } from "../actions";
import { ShapeIcon } from "../icons";
import { ViewHeader } from "./common";
import { useIsDesktop } from "../hooks";
import { DESKTOP_QUERY } from "../sheet";

/**
 * Desktop: click anything on the map to look there (a marker shows the spot).
 * Phones: move the map under the center crosshair, then tap "What's here?".
 */

export default function PickView() {
  const [state, setState] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [error, setError] = useState("");
  const [res, setRes] = useState<{ here: PlaceResult[]; inside: PlaceResult[] }>({ here: [], inside: [] });
  const [stale, setStale] = useState(false);
  const [chosen, setChosen] = useState<Outline | null>(null);
  const [loadingKey, setLoadingKey] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const units = useSettings((s) => s.units);
  const desktop = useIsDesktop();
  const ctl = useRef<AbortController | null>(null);
  const marker = useRef<maplibregl.Marker | null>(null);
  const results = useRef<HTMLDivElement>(null);
  /** On phones, bring the first results of each look into view (they start low in the half-height sheet). */
  const revealResults = useRef(false);

  const lookup = async (at?: [number, number], showMarker = true) => {
    ctl.current?.abort();
    ctl.current = new AbortController();
    revealResults.current = true;
    const [lng, lat] = at ?? visibleCenter();
    const m = getMap();
    if (at && showMarker && m) {
      if (!marker.current) {
        const el = document.createElement("div");
        el.className = "pick-marker";
        marker.current = new (getMapLibre().Marker)({ element: el });
      }
      marker.current.setLngLat(at).addTo(m);
    }
    setState("loading");
    setSearching(true);
    setRes({ here: [], inside: [] });
    setChosen(null);
    setPreview(null);
    try {
      setStale(false);
      const r = await whatsHere(lng, lat, ctl.current.signal, (partial) => {
        setRes(partial);
        if (partial.here.length + partial.inside.length) setState("done");
      });
      setRes(r);
      setState("done");
      setSearching(false);
    } catch (e) {
      setSearching(false);
      if ((e as Error).name === "AbortError") return;
      setError(e instanceof ServiceError ? e.message : "The map lookup service didn't answer. Try again in a few seconds.");
      setState("error");
    }
  };

  useEffect(() => {
    useUI.getState().setMode("pick");
    const m = getMap();
    // Only the person moving the map makes "Look here instead" worth offering, not "Show" zooming to a result.
    const onMove = (e: { originalEvent?: Event }) => e.originalEvent && setStale(true);
    m?.on("dragstart", onMove);
    m?.on("zoomstart", onMove);
    document.body.classList.add("is-picking");
    mapClickHandler.current = (ll) => {
      if (window.matchMedia(DESKTOP_QUERY).matches) lookup(ll);
      else {
        // Phones look under the crosshair: a tap slides the map so the crosshair sits on that spot,
        // rather than dropping a second marker somewhere else.
        getMap()?.easeTo({ center: ll, duration: 300 });
        lookup(ll, false);
      }
      return true;
    };
    return () => {
      useUI.getState().setMode("browse");
      mapClickHandler.current = null;
      document.body.classList.remove("is-picking");
      marker.current?.remove();
      m?.off("dragstart", onMove);
      m?.off("zoomstart", onMove);
      setPreview(null);
      ctl.current?.abort();
    };
  }, []);

  // Results arrive in batches; keep them in view until the look is finished.
  const resultCount = res.here.length + res.inside.length;
  useEffect(() => {
    if (desktop || !resultCount || !revealResults.current) return;
    if (!searching) revealResults.current = false;
    const el = results.current;
    const sc = el?.closest<HTMLElement>(".panel__scroll");
    if (!el || !sc) return;
    // Scroll so the results start near the top of the sheet; the button stays just above them.
    const top = sc.scrollTop + el.getBoundingClientRect().top - sc.getBoundingClientRect().top - 64;
    sc.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
  }, [resultCount, searching, desktop]);

  const choose = async (r: PlaceResult) => {
    setLoadingKey(r.key);
    try {
      const o = await fetchOutline(r);
      setChosen(o);
      setPreview(o.geometry);
      fitGeometry(o.geometry, { maxZoom: 17 });
    } catch (e) {
      setError(e instanceof ServiceError ? e.message : "Couldn't load that outline.");
      setState("error");
    } finally {
      setLoadingKey(null);
    }
  };

  const row = (r: PlaceResult) => {
    const isChosen = chosen?.key === r.key;
    return (
      <div key={r.key} className="row row--pick" aria-selected={isChosen} style={{ cursor: "default" }}>
        <span className="row__ico"><ShapeIcon icon={r.icon} size={17} /></span>
        <button type="button" className="row__main" style={{ border: 0, background: "none", textAlign: "left", padding: 0 }} onClick={() => choose(r)}>
          <b>{r.name}</b>
          <small><span>{r.type}</span>{isChosen && <Literal>{` · ${formatArea(geometryArea(chosen.geometry), units)}`}</Literal>}</small>
        </button>
        {loadingKey === r.key ? <Loader2 size={18} className="spin" /> : isChosen ? (
          <button type="button" className="btn btn--primary btn--sm" onClick={() => addPlace(chosen, "origin", "pick")}><Plus size={15} /> Add</button>
        ) : (
          <button type="button" className="btn btn--sm" onClick={() => choose(r)}>Show</button>
        )}
      </div>
    );
  };

  return (
    <>
      <ViewHeader title="Pick on map" close />
      <div className="panel__scroll">
        {desktop ? (
          <p style={{ marginTop: 0 }} className="pick-hint">
            <MousePointerClick size={18} /> <span key={state}>{state === "loading" ? "Looking…" : state === "idle" ? "Click anything on the map to see what's there." : "Click somewhere else to look there instead."}</span>
          </p>
        ) : (
          <>
            <p style={{ marginTop: 0 }}>Put the crosshair on something, or tap it.</p>
            <button type="button" className="btn btn--primary" onClick={() => lookup()} disabled={state === "loading"} style={{ width: "100%" }}>
              {state === "loading" ? <Loader2 size={18} className="spin" /> : stale && state === "done" ? <RefreshCw size={18} /> : <Crosshair size={18} />}
              <span key={`${state}:${stale}`}>{state === "loading" ? "Looking…" : stale && state === "done" ? "Look here instead" : "What's here?"}</span>
            </button>
          </>
        )}
        {state === "error" && (
          <div className="notice" role="alert">
            <span>{error}</span>
            <button type="button" className="btn btn--sm" onClick={() => lookup()}>Try again</button>
          </div>
        )}
        {state === "done" && (
          <div aria-live="polite" ref={results}>
            {!searching && res.here.length + res.inside.length === 0 && <p className="muted">Nothing with an outline right here. Try a building, park or lake.</p>}
            {res.here.length > 0 && <div className="sec"><span>Right here</span></div>}
            {res.here.map(row)}
            {res.inside.length > 0 && <div className="sec"><span>It's inside</span></div>}
            {res.inside.map(row)}
            {searching && <div className="skeleton" aria-label="Still looking" />}
          </div>
        )}
      </div>
    </>
  );
}
