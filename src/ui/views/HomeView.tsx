import { useEffect, useLayoutEffect, useRef } from "react";
import { Crosshair, PenLine, Shapes, Search } from "lucide-react";
import { useUI } from "../../state/ui";
import { useShapes } from "../../state/shapes";
import { ShapeRow } from "./common";
import { useSwatch } from "../hooks";
import { TRY, runTry } from "../try";

/**
 * The phone sheet's home page. At its smallest the sheet shows just the search box (like Apple
 * Maps, HERE WeGo and Petal Maps); the tools and your shapes fade in as it grows (see .home-body).
 */
export default function HomeView() {
  const shapes = useShapes((s) => s.shapes);
  // Once the saved session has loaded, so a returning visit doesn't count as empty for a moment.
  const empty = useShapes((s) => s.hydrated && s.shapes.length === 0);
  const swatch = useSwatch();
  const ui = useUI.getState();

  // An empty map has nothing to show at the smallest size, so it opens at half height: a first visit
  // sees the tools and the examples straight away.
  useEffect(() => {
    if (empty && useUI.getState().sheetSnap === "peek") useUI.getState().set({ sheetSnap: "half" });
  }, [empty]);

  // The smallest size is the handle and the search box with a little room below. Measured rather
  // than fixed, so the box still fits when the phone's text size is turned up.
  const omni = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = omni.current;
    if (!el) return;
    const measure = () => {
      const peek = Math.round(el.offsetTop + el.offsetHeight + 16);
      if (peek !== useUI.getState().homePeek) useUI.getState().set({ homePeek: peek });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <>
      <div className="omni" ref={omni}>
        <button type="button" className="omni__fake" onClick={() => ui.go({ name: "search" })}>
          <Search size={18} className="omni__lead" aria-hidden="true" />
          Search anything
        </button>
      </div>
      <div className="panel__scroll home-scroll">
        <div className="home-body">
          <div className="tools">
            <button type="button" className="tool" style={{ ["--c" as string]: swatch(2) }} onClick={() => ui.go({ name: "pick" })}>
              <Crosshair size={22} /> Pick on map
            </button>
            <button type="button" className="tool" style={{ ["--c" as string]: swatch(1) }} onClick={() => ui.go({ name: "create" })}>
              <PenLine size={22} /> Create
            </button>
            <button type="button" className="tool" style={{ ["--c" as string]: swatch(4) }} onClick={() => ui.go({ name: "objects" })}>
              <Shapes size={22} /> Objects
            </button>
          </div>

          {shapes.length === 0 ? (
            <>
              <div className="chips chips--scroll" style={{ margin: "0 0 2px" }} role="group" aria-labelledby="try-label">
                <span id="try-label" className="chips__label">Try</span>
                {TRY.map((t, i) => (
                  <button key={t.label} type="button" className="chip chip--tint" style={{ ["--c" as string]: swatch(t.tint) }} onClick={() => runTry(i)}>
                    {t.label}
                  </button>
                ))}
              </div>
              <div className="empty">
                <EmptyArt />
                <h3>What do you want to compare?</h3>
                <p>Find any place on Earth, then drag it anywhere else. It keeps its true size wherever it goes.</p>
                <button type="button" className="linkbtn" onClick={() => ui.set({ helpPage: "about" })}>About this site</button>
              </div>
            </>
          ) : (
            <>
              <div className="sec"><span>On the map · {shapes.length}</span></div>
              {[...shapes].reverse().map((s) => <ShapeRow key={s.id} s={s} />)}
              <div className="sec"><span>Try something else</span></div>
              <div className="chips">
                {TRY.map((t, i) => (
                  <button key={t.label} type="button" className="chip chip--tint" style={{ ["--c" as string]: swatch(t.tint) }} onClick={() => runTry(i)}>
                    {t.label}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}

function EmptyArt() {
  return (
    <svg className="empty__art" viewBox="0 0 120 84" aria-hidden="true">
      <path d="M14 58 C10 40 26 22 44 24 C58 26 60 12 76 14 C92 16 100 30 96 44 C92 58 76 70 56 68 C36 66 18 74 14 58Z" fill="color-mix(in oklch, var(--accent) 18%, transparent)" stroke="var(--accent)" strokeWidth="2.5" strokeDasharray="5 4" />
      <path d="M52 34 L78 30 L84 58 L56 62Z" fill="color-mix(in oklch, #ec7c0e 25%, transparent)" stroke="#ec7c0e" strokeWidth="2.5" strokeLinejoin="round" />
      <circle cx="68" cy="46" r="7" fill="#ec7c0e" stroke="#fff" strokeWidth="2" />
      <path d="M30 40 l-8 -6 M30 40 l-9 4" stroke="var(--text-muted)" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
