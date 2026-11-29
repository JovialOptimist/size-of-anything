/**
 * The one container for task UI. On desktop: a panel docked to the left edge
 * (search and the three tools, with a drawer that opens below for everything
 * else). On phones: a bottom sheet with three heights and a full-screen search view.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Search, Crosshair, PenLine, Shapes, X } from "lucide-react";
import { useUI, currentRoute, type Route, type SheetSnap } from "../state/ui";
import { useIsDesktop } from "./hooks";
import { useMediaQuery } from "../state/settings";
import { useSearch } from "../state/search";
import { useSwatch } from "./hooks";
import { getMap, setMapPadding, setPaddingSource } from "../map/mapCore";
import { panelPadding, sheetHeights, sheetPadding, targetPadding, viewportHeight } from "./sheet";
import { useShapes } from "../state/shapes";
import HomeView from "./views/HomeView";
import SearchView from "./views/SearchView";
import DetailView from "./views/DetailView";
import CreateView from "./views/CreateView";
import ObjectsView from "./views/ObjectsView";
import PickView from "./views/PickView";
import DrawView from "./views/DrawView";

function RouteView({ route }: { route: Route }) {
  switch (route.name) {
    case "home": return <HomeView />;
    case "search": return <SearchView />;
    case "detail": return <DetailView id={route.id} />;
    case "create": return <CreateView />;
    case "objects": return <ObjectsView />;
    case "pick": return <PickView />;
    case "draw": return <DrawView />;
  }
}

export default function Shell() {
  const desktop = useIsDesktop();
  const route = useUI((s) => currentRoute(s));
  // Phones: a result's page keeps its search underneath (back returns to the results), and the
  // box starts empty again once search is closed.
  const searchOpen = useUI((s) => s.stack.some((r) => r.name === "search"));
  useEffect(() => {
    if (!desktop && !searchOpen) useSearch.setState({ q: "" });
  }, [desktop, searchOpen]);
  return desktop ? (
    <>
      <Dock route={route} />
      <PaddingSync desktop sheetHeight={0} />
    </>
  ) : route.name === "search" ? (
    <div className="fullsearch" role="dialog" aria-label="Search">
      <SearchView />
    </div>
  ) : (
    <Sheet routeName={route.name}>
      <RouteView route={route} />
    </Sheet>
  );
}

const TOOL_FOR: Partial<Record<Route["name"], string>> = { pick: "pick", create: "create", draw: "create", objects: "objects" };

/**
 * Like Google Maps: at rest, a floating card with the search box and the three
 * tools. Opening anything docks it to the left edge, full height, showing just
 * that page (search has its own box); closing the page brings the card back.
 */
function Dock({ route }: { route: Route }) {
  const swatch = useSwatch();
  const q = useSearch((s) => s.q);
  // The tagline greets an empty map (once the saved session has loaded, so it doesn't flash).
  const empty = useShapes((s) => s.hydrated && s.shapes.length === 0);
  const head = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [headH, setHeadH] = useState(140);
  const open = route.name !== "home";
  const expanded = open;
  // Scrolling stays off until the panel has finished growing, so no scrollbar flashes up mid-animation.
  const [settled, setSettled] = useState(false);
  const ui = useUI.getState();

  useEffect(() => {
    setSettled(false);
    if (!expanded) return;
    const t = setTimeout(() => setSettled(true), 400); // in case transitionend never comes (reduced motion)
    return () => clearTimeout(t);
  }, [expanded]);

  useLayoutEffect(() => {
    const el = head.current!;
    // Hidden while docked; keep the last height so the card animates back to it.
    const ro = new ResizeObserver(() => el.offsetHeight > 0 && setHeadH(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Leaving search clears the box.
  useEffect(() => {
    if (route.name !== "search") useSearch.setState({ q: "" });
  }, [route.name]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" || e.key === "ArrowDown") {
      e.preventDefault();
      useSearch.setState({ pending: e.key === "Enter" && q.trim() !== "" });
      ui.go({ name: "search" });
    } else if (e.key === "Escape") {
      if (q) useSearch.setState({ q: "" });
      else input.current?.blur();
    }
  };

  const tool = (name: "pick" | "create" | "objects", label: string, icon: ReactNode, slot: number) => {
    const on = TOOL_FOR[route.name] === name;
    return (
      <button type="button" className="tool" aria-pressed={on} style={{ ["--c" as string]: swatch(slot) }} onClick={() => {
        if (on && expanded) return ui.home();
        ui.go({ name });
      }}>
        {icon} {label}
      </button>
    );
  };

  return (
    <div className="dock-wrap">
    <aside
      className={`dock${expanded ? " is-open" : ""}${expanded && settled ? " is-settled" : ""}`}
      onTransitionEnd={(e) => e.target === e.currentTarget && e.propertyName === "height" && expanded && setSettled(true)}
      style={{ ["--head-h" as string]: `${headH}px` }}
      aria-label="Size of Anything panel"
    >
      <div className="dock__head" ref={head}>
        <div className="omni" role="search">
          <Search size={18} className="muted omni__lead" aria-hidden="true" />
          <input
            ref={input}
            id="dock-search"
            role="combobox"
            aria-expanded={route.name === "search"}
            aria-controls="search-results"
            aria-autocomplete="list"
            aria-label="Search places and things"
            placeholder="Search anything"
            value={q}
            onChange={(e) => useSearch.setState({ q: e.target.value })}
            onKeyDown={onKeyDown}
            onFocus={() => {
              // Focusing the box opens the search drawer straight away.
              ui.go({ name: "search" });
            }}
            enterKeyHint="search"
          />
          {route.name === "search" || q ? (
            <button type="button" className="iconbtn" aria-label="Close search" onClick={() => { useSearch.setState({ q: "" }); if (route.name === "search") ui.home(); }}><X size={18} /></button>
          ) : null}
        </div>
        <div className="tools">
          {tool("pick", "Pick on map", <Crosshair size={22} />, 2)}
          {tool("create", "Create", <PenLine size={22} />, 1)}
          {tool("objects", "Objects", <Shapes size={22} />, 4)}
        </div>
        {empty && (
          <p className="dock__tagline">
            A website to teach the scale of every place, object, or thing in our world.{" "}
            <button type="button" className="linkbtn" onClick={() => ui.set({ helpPage: "about" })}>About</button>
          </p>
        )}
      </div>
      <div className="dock__drawer" inert={!expanded}>
        {open && <RouteView route={route} />}
      </div>
    </aside>
    </div>
  );
}

/** How far past its small size the sheet grows while `grow` goes from 0 to 1. */
const GROW_RANGE = 56;

/** Sheet sizes from smallest to largest (on a short screen, half can be smaller than the small size). */
const bySize = (heights: Record<SheetSnap, number>) => (Object.keys(heights) as SheetSnap[]).sort((a, b) => heights[a] - heights[b]);

interface TouchDrag {
  x0: number;
  y0: number;
  h0: number;
  /** The scrolling part of the page the finger started on, if any. */
  scroller: HTMLElement | null;
  /** Undecided until the finger has moved a little; then the sheet follows it, or the page scrolls. */
  mode: "undecided" | "sheet" | "native";
  height: number;
  samples: [number, number][];
}

/**
 * The phone panel: a sheet with three sizes. Drag it anywhere to resize it, like a maps app: until
 * it's full height, sliding a finger up or down moves the sheet rather than scrolling what's in it.
 * At full height the page scrolls, and pulling down from the top of the page shrinks the sheet.
 * Rows that scroll sideways (chips) still scroll sideways. A tap on the handle steps through the sizes.
 */
function Sheet({ routeName, children }: { routeName: Route["name"]; children: ReactNode }) {
  const snap = useUI((s) => s.sheetSnap);
  const [vh, setVh] = useState(viewportHeight);
  const [drag, setDrag] = useState<number | null>(null);
  const ref = useRef<HTMLElement>(null);
  const suppressClickUntil = useRef(0);

  useEffect(() => {
    const on = () => setVh(viewportHeight());
    window.addEventListener("resize", on);
    window.visualViewport?.addEventListener("resize", on);
    return () => {
      window.removeEventListener("resize", on);
      window.visualViewport?.removeEventListener("resize", on);
    };
  }, []);

  const homePeek = useUI((s) => s.homePeek);
  const heights = sheetHeights(routeName, vh, homePeek);
  const h = drag ?? heights[snap];
  // How far the sheet has grown past its small size, from 0 to 1 over the first GROW_RANGE pixels.
  // Pages use it to change what they show as the sheet grows (home fades in everything below its
  // search box), following the finger while dragging and the sheet's own animation otherwise.
  const grow = Math.min(1, Math.max(0, (h - heights.peek) / GROW_RANGE));
  // The latest values, for the touch listeners (attached once).
  const now = useRef({ heights, snap, h });
  now.current = { heights, snap, h };

  /** Settle after a drag: a flick goes on to the next size that way, a slow drag to the nearest size. */
  const settle = (height: number, velocity: number) => {
    const hs = now.current.heights;
    const order = bySize(hs);
    let next: SheetSnap;
    if (velocity < -0.4) next = order.find((k) => hs[k] > height + 1) ?? order[order.length - 1];
    else if (velocity > 0.4) next = [...order].reverse().find((k) => hs[k] < height - 1) ?? order[0];
    else next = order.reduce((a, b) => (Math.abs(hs[b] - height) < Math.abs(hs[a] - height) ? b : a));
    setDrag(null);
    useUI.getState().set({ sheetSnap: next });
    // A drag that started on a button mustn't also press it.
    suppressClickUntil.current = performance.now() + 400;
  };
  const clampHeight = (v: number) => Math.max(110, Math.min(now.current.heights.full, v));

  useEffect(() => {
    const el = ref.current!;
    let g: TouchDrag | null = null;
    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        if (g?.mode === "sheet") settle(g.height, 0);
        g = null;
        return;
      }
      const t = e.touches[0];
      const scroller = (e.target as Element).closest<HTMLElement>(".panel__scroll");
      g = { x0: t.clientX, y0: t.clientY, h0: now.current.h, scroller, mode: "undecided", height: now.current.h, samples: [[e.timeStamp, t.clientY]] };
    };
    const onMove = (e: TouchEvent) => {
      if (!g || e.touches.length !== 1) return;
      const t = e.touches[0];
      if (g.mode === "undecided") {
        const dx = t.clientX - g.x0, dy = t.clientY - g.y0;
        if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
        const sc = g.scroller;
        const scrolls = !!sc && sc.scrollHeight > sc.clientHeight + 1;
        const sheetMoves = Math.abs(dy) >= Math.abs(dx) && (now.current.snap !== "full" || !scrolls || (dy > 0 && sc!.scrollTop <= 0));
        // Once the browser has started scrolling, the move can't be taken back.
        if (!sheetMoves || !e.cancelable) {
          g.mode = "native";
          return;
        }
        g.mode = "sheet";
        g.y0 = t.clientY;
        g.samples = [[e.timeStamp, t.clientY]];
      }
      if (g.mode !== "sheet") return;
      e.preventDefault();
      g.height = clampHeight(g.h0 - (t.clientY - g.y0));
      g.samples.push([e.timeStamp, t.clientY]);
      if (g.samples.length > 6) g.samples.shift();
      setDrag(g.height);
    };
    const onEnd = () => {
      if (g?.mode === "sheet") {
        const [[t0, y0], [t1, y1]] = [g.samples[0], g.samples[g.samples.length - 1]];
        settle(g.height, t1 > t0 ? (y1 - y0) / (t1 - t0) : 0);
      }
      g = null;
    };
    const onClick = (e: MouseEvent) => {
      if (performance.now() < suppressClickUntil.current) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd);
    el.addEventListener("touchcancel", onEnd);
    el.addEventListener("click", onClick, true);
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onEnd);
      el.removeEventListener("click", onClick, true);
    };
  }, []);

  // A mouse drags the handle (touch is handled above, anywhere on the sheet).
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === "touch") return;
    const startY = e.clientY;
    const startH = h;
    let moved = false;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientY - startY) < 4) return;
      moved = true;
      setDrag(clampHeight(startH - (ev.clientY - startY)));
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (moved) settle(clampHeight(startH - (ev.clientY - startY)), 0);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const step = () => {
    const order = bySize(heights);
    useUI.getState().set({ sheetSnap: order[(order.indexOf(snap) + 1) % order.length] });
  };

  return (
    <>
      <section ref={ref} className={`sheet sheet--${snap}${grow > 0 ? " is-expanded" : ""}${drag !== null ? " is-dragging" : ""}`} style={{ height: h, ["--grow" as string]: grow.toFixed(3) }} aria-label="Size of Anything panel">
        <button type="button" className="sheet__grab" onPointerDown={onPointerDown} onClick={step} aria-label={`Resize panel (now ${snap === "peek" ? "small" : snap === "half" ? "half height" : "full height"})`} />
        {children}
      </section>
      <PaddingSync desktop={false} sheetHeight={h} />
    </>
  );
}

/** Keep the map's padding (and therefore its "visible center") in sync with the panel or sheet. */
function PaddingSync({ desktop, sheetHeight }: { desktop: boolean; sheetHeight: number }) {
  const narrow = useMediaQuery("(max-width: 1000px)");
  useLayoutEffect(() => {
    // Camera moves made as a page opens use the padding that page will have, before this catches up.
    setPaddingSource(targetPadding);
    return () => setPaddingSource(null);
  }, []);
  useLayoutEffect(() => {
    const pad = desktop ? panelPadding() : sheetPadding(sheetHeight);
    document.documentElement.style.setProperty("--sheet-h", `${pad.bottom}px`);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const apply = () => {
      if (!getMap()) timer = setTimeout(apply, 150);
      else setMapPadding(pad);
    };
    apply();
    return () => clearTimeout(timer);
  }, [desktop, sheetHeight, narrow]);
  return null;
}
