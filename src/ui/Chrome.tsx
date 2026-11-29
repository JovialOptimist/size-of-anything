/** Map controls, share dialog, toasts, live region and keyboard shortcuts. */
import { useEffect, useRef, useState } from "react";
import { Undo2, Redo2, Share2, CircleHelp, LocateFixed, Plus, Minus, Link, Check, X, Settings, ArrowUpRight, Menu, Info, MessageSquare, Heart, Trash2, History } from "lucide-react";
import { useUI, announce } from "../state/ui";
import { useSettings, useIsDark, type Basemap } from "../state/settings";
import { useShapes } from "../state/shapes";
import { useToasts, holdToast, releaseToast, toast } from "../state/toasts";
import { getMap } from "../map/mapCore";
import { shareTitle, shareUrl } from "../share/url";
import { useIsDesktop } from "./hooks";
import { undo, redo } from "./actions";
import { Seg, US, SettingsBody, HelpBody, AboutBody, FeedbackBody } from "./views/InfoViews";
import { OLD_VERSION_URL, SUPPORT_URL } from "../config";
import { VERSION_SEEN_KEY, closeVersionDialog } from "./versionPrompt";
import { track, useStats } from "../analytics";
import { IS_MAC } from "./platform";

/** The button to put focus back on when the dialog that's open closes: the one that opened it. */
let returnFocusTo: string | null = null;

/**
 * For a dialog: once it closes, focus goes back to the button that opened it (Share, or Menu for
 * anything opened from the menu), so keyboard and screen-reader users don't lose their place.
 */
function useReturnFocus(open: boolean) {
  useEffect(() => {
    if (!open) return;
    // Runs once the dialog is already gone from the page, so focus can move straight away.
    return () => {
      const id = returnFocusTo;
      returnFocusTo = null;
      if (id) document.getElementById(id)?.focus({ preventScroll: true });
    };
  }, [open]);
}

/**
 * A dialog's Escape: close it, and stop there, so the page-wide Escape (which deselects a shape and
 * leaves its page) doesn't act on the same key press.
 */
const onEscape = (close: () => void) => (e: React.KeyboardEvent) => {
  if (e.key !== "Escape") return;
  e.stopPropagation();
  close();
};

/**
 * The buttons over the map. Along the top, only Share and Menu (help, about, settings and the rest
 * live in the menu). Down the right, by the thumb: undo and redo once there's something to undo,
 * then Layers and your location (and zoom on desktop).
 */
export function MapControls() {
  const desktop = useIsDesktop();
  const layersOpen = useUI((s) => s.layersOpen);
  const menuOpen = useUI((s) => s.menuOpen);
  const basemap = useSettings((s) => s.basemap);
  const isDark = useIsDark();
  const mode = useUI((s) => s.mode);
  const sheetFull = useUI((s) => s.sheetSnap === "full");
  const canUndo = useShapes((s) => s.past.length > 0);
  const canRedo = useShapes((s) => s.future.length > 0);
  const thumb = basemap === "satellite" ? "thumb-sat" : isDark ? "thumb-dark" : "thumb-map";
  const showTop = mode === "browse" && (desktop || !sheetFull);
  // The menu goes with its button (into Pick on map or Draw, or under a full-height sheet).
  useEffect(() => {
    if (!showTop && useUI.getState().menuOpen) useUI.getState().set({ menuOpen: false });
  }, [showTop]);
  return (
    <>
      {showTop && (
        <div className="ctl-top">
          {/* While the menu is open, a tap anywhere else only closes it (rather than also selecting a
              shape or moving the map underneath), like the Layers card's backdrop on phones. */}
          {menuOpen && <div className="menu-catch" aria-hidden="true" onClick={() => useUI.getState().set({ menuOpen: false })} />}
          <button type="button" id="share-btn" className="pill" onClick={() => { returnFocusTo = "share-btn"; useUI.getState().set({ shareOpen: true, menuOpen: false }); }}><Share2 size={18} /> Share</button>
          <div style={{ position: "relative" }}>
            <button type="button" id="menu-btn" className="pill" aria-haspopup="menu" aria-expanded={menuOpen} aria-controls={menuOpen ? "site-menu" : undefined} onClick={() => useUI.getState().set({ menuOpen: !menuOpen, layersOpen: false })}>
              {menuOpen ? <X size={18} /> : <Menu size={18} />} Menu
            </button>
            {menuOpen && <SiteMenu />}
          </div>
        </div>
      )}
      <div className="ctl-right" hidden={!desktop && sheetFull} style={{ bottom: desktop ? 32 : "calc(var(--sheet-h, 196px) + 12px)" }}>
        {mode === "browse" && (canUndo || canRedo) && (
          <div className="history" role="group" aria-label="History">
            <button type="button" aria-label="Undo" title={IS_MAC ? "Undo (⌘Z)" : "Undo (Ctrl+Z)"} disabled={!canUndo} onClick={undo}><Undo2 size={18} /></button>
            <button type="button" aria-label="Redo" title={IS_MAC ? "Redo (⇧⌘Z)" : "Redo (Ctrl+Shift+Z)"} disabled={!canRedo} onClick={redo}><Redo2 size={18} /></button>
          </div>
        )}
        <div style={{ position: "relative" }}>
          <button type="button" className="layers-btn" aria-expanded={layersOpen} aria-label="Map layers" onClick={() => useUI.getState().set({ layersOpen: !layersOpen, settingsOpen: false, menuOpen: false })}>
            <span className={`layers-btn__thumb ${thumb}`} />
            Layers
          </button>
          {layersOpen && desktop && <LayersPopover />}
        </div>
        <button type="button" className="round" aria-label="Go to my location" onClick={() => {
          navigator.geolocation?.getCurrentPosition(
            (p) => getMap()?.flyTo({ center: [p.coords.longitude, p.coords.latitude], zoom: 14 }),
            () => toast({ text: "Couldn't get your location. Check your browser's location permission.", tone: "error" })
          );
        }}><LocateFixed size={20} /></button>
        {desktop && (
          <div className="zoom">
            <button type="button" aria-label="Zoom in" onClick={() => getMap()?.zoomIn()}><Plus size={18} /></button>
            <button type="button" aria-label="Zoom out" onClick={() => getMap()?.zoomOut()}><Minus size={18} /></button>
          </div>
        )}
      </div>
      {/* On a phone the layers open as a card along the bottom, over the sheet, like a dialog: the
          popover beside the button could run off the top of the screen when the sheet is tall,
          and a tap outside should close it rather than act on the map underneath. */}
      {layersOpen && !desktop && (
        <>
          <div className="scrim" onClick={() => useUI.getState().set({ layersOpen: false })} />
          <LayersPopover sheet />
        </>
      )}
    </>
  );
}

/**
 * The site menu, under its button: a short list of places to go, each opening its own dialog
 * (or link). Arrow keys move through it; Escape, Tab, a tap outside or Android back closes it.
 */
function SiteMenu() {
  const ref = useRef<HTMLDivElement>(null);
  const shapeCount = useShapes((s) => s.shapes.length);
  const close = (focusButton = false) => {
    useUI.getState().set({ menuOpen: false });
    if (focusButton) document.getElementById("menu-btn")?.focus();
  };
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, []);
  const onKeyDown = (e: React.KeyboardEvent) => {
    const items = [...ref.current!.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')];
    const i = items.indexOf(document.activeElement as HTMLElement);
    const to = (n: number) => { e.preventDefault(); items[(n + items.length) % items.length]?.focus(); };
    if (e.key === "ArrowDown") to(i + 1);
    else if (e.key === "ArrowUp") to(i - 1);
    else if (e.key === "Home") to(0);
    else if (e.key === "End") to(items.length - 1);
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(true); }
    else if (e.key === "Tab") close();
  };
  /** Close the menu and open something else in the same update (one step for the back button). */
  const open = (patch: Parameters<ReturnType<typeof useUI.getState>["set"]>[0]) => {
    returnFocusTo = "menu-btn";
    useUI.getState().set({ menuOpen: false, layersOpen: false, ...patch });
  };
  const clearMap = () => {
    if (!shapeCount) return;
    useShapes.getState().clear();
    close();
    toast({ text: `Cleared ${shapeCount} shape${shapeCount === 1 ? "" : "s"}`, action: { label: "Undo", run: undo } });
    announce(`Cleared ${shapeCount} shape${shapeCount === 1 ? "" : "s"} from the map. Undo is in the message at the bottom of the screen.`);
  };
  return (
    <div ref={ref} id="site-menu" className="menu-pop" role="menu" aria-labelledby="menu-btn" onKeyDown={onKeyDown}>
      <button type="button" role="menuitem" className="menu-item" onClick={() => open({ helpPage: "help", settingsOpen: false })}><CircleHelp size={18} /> How it works</button>
      <button type="button" role="menuitem" className="menu-item" onClick={() => open({ helpPage: "about", settingsOpen: false })}><Info size={18} /> About</button>
      <button type="button" role="menuitem" className="menu-item" onClick={() => open({ helpPage: "feedback", settingsOpen: false })}><MessageSquare size={18} /> Send feedback</button>
      {/* Leaves the site (in a new tab): says where it goes, with the usual arrow for a link out. */}
      <a role="menuitem" className="menu-item" href={SUPPORT_URL} target="_blank" rel="noopener noreferrer" onClick={() => close()}>
        <Heart size={18} /> <span>Buy me a coffee<small>On buymeacoffee.com<span className="sr-only"> (opens in a new tab)</span></small></span>
        <ArrowUpRight size={16} className="menu-item__out" aria-hidden="true" />
      </a>
      <div className="menu-sep" role="separator" />
      <button type="button" role="menuitem" className="menu-item" onClick={() => open({ settingsOpen: true, helpPage: null })}><Settings size={18} /> Settings</button>
      <button type="button" role="menuitem" className="menu-item" aria-disabled={!shapeCount} onClick={clearMap}>
        <Trash2 size={18} /> <span>Clear the map{shapeCount > 0 && <small>{shapeCount} shape{shapeCount === 1 ? "" : "s"}</small>}</span>
      </button>
      <div className="menu-sep" role="separator" />
      <button type="button" role="menuitem" className="menu-item menu-item--quiet" onClick={() => open({ versionOpen: true })}>
        <History size={18} /> <span>Switch to the old version<small>As it was before the rebuild</small></span>
      </button>
    </div>
  );
}

function LayersPopover({ sheet = false }: { sheet?: boolean }) {
  const s = useSettings();
  const isDark = useIsDark();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = () => useUI.getState().set({ layersOpen: false });
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    // Beside the button, a press anywhere else closes it (the phone card has its own scrim).
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element;
      if (!sheet && !ref.current?.contains(t) && !t.closest?.(".layers-btn")) close();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown, true);
    };
  }, [sheet]);
  // Tracked here, where people pick layers, so "Reset settings" isn't counted as a layer change.
  const pickBasemap = (b: Basemap) => {
    if (s.basemap !== b) track("change_layer", { layer: b });
    s.set("basemap", b);
  };
  const toggleGlobe = () => {
    track("change_layer", { layer: s.globe ? "globe_off" : "globe_on" });
    s.set("globe", !s.globe);
  };
  return (
    <div ref={ref} className={`layers-pop${sheet ? " layers-pop--sheet" : ""}`} role="dialog" aria-label="Map layers" aria-modal={sheet || undefined}>
      <div className="inline" style={{ justifyContent: "space-between" }}>
        <h3>Map layers</h3>
        <button type="button" className="iconbtn" aria-label="Close" onClick={() => useUI.getState().set({ layersOpen: false })}><X size={18} /></button>
      </div>
      <div className="layer-opts">
        <button type="button" className="layer-opt" aria-pressed={s.basemap === "map"} onClick={() => pickBasemap("map")}>
          <span className={`layers-btn__thumb ${isDark ? "thumb-dark" : "thumb-map"}`} />Map
        </button>
        <button type="button" className="layer-opt" aria-pressed={s.basemap === "satellite"} onClick={() => pickBasemap("satellite")}>
          <span className="layers-btn__thumb thumb-sat" />Satellite
        </button>
        <button type="button" className="layer-opt" aria-pressed={s.globe} onClick={toggleGlobe}>
          <span className="layers-btn__thumb thumb-globe" />Globe
        </button>
      </div>
      <div className="layers-units">
        <span>Units</span>
        <Seg label="Units" value={s.units} onChange={(v) => s.set("units", v)} options={[["metric", "Metric"], ["us", US]]} />
      </div>
      <p key={s.globe ? "on" : "off"} className="muted" style={{ margin: 0, fontSize: 12.5 }}>
        {s.globe ? "Globe is on: zoom out to see the whole Earth without Mercator stretching." : "Tip: turn on the globe and zoom out to see true sizes without any stretching."}
      </p>
    </div>
  );
}

/** Settings: a dialog, like How it works and Share. */
export function SettingsDialog() {
  const open = useUI((s) => s.settingsOpen);
  useReturnFocus(open);
  if (!open) return null;
  const close = () => useUI.getState().set({ settingsOpen: false });
  return (
    <>
      <div className="scrim" onClick={close} />
      <div className="dialog dialog--wide dialog--settings" role="dialog" aria-modal="true" aria-labelledby="settings-h" onKeyDown={onEscape(close)}>
        <div className="inline dialog__head">
          <h2 id="settings-h">Settings</h2>
          <button type="button" className="iconbtn" aria-label="Close" autoFocus onClick={close}><X size={20} /></button>
        </div>
        <div className="dialog__body"><SettingsBody /></div>
      </div>
    </>
  );
}

const HELP_TITLES = { help: "How it works", about: "About", feedback: "Send feedback" } as const;

/** How it works, About and Feedback: reading material, in a dialog like Share. Each opens from the menu on its own. */
export function HelpDialog() {
  const page = useUI((s) => s.helpPage);
  useReturnFocus(page !== null);
  if (!page) return null;
  const close = () => useUI.getState().set({ helpPage: null });
  return (
    <>
      <div className="scrim" onClick={close} />
      <div className="dialog dialog--wide" role="dialog" aria-modal="true" aria-labelledby="help-h" onKeyDown={onEscape(close)}>
        <div className="inline dialog__head">
          <h2 id="help-h">{HELP_TITLES[page]}</h2>
          <button type="button" className="iconbtn" aria-label="Close" autoFocus onClick={close}><X size={20} /></button>
        </div>
        <div className="dialog__body">
          {page === "help" ? <HelpBody /> : page === "about" ? <AboutBody /> : <FeedbackBody />}
        </div>
      </div>
    </>
  );
}

/** Things the old version saved in this browser: if any are here, this person has used it. */
const OLD_VERSION_KEYS = ["sizeOfAnything_history", "sizeOfAnything_dismissedMessages", "openedShare", "theme"];

/**
 * Welcome back: tells people who used the old version that it's still around.
 * Shows once on its own (only to returning visitors), and from the menu any time.
 */
export function VersionDialog() {
  const open = useUI((s) => s.versionOpen);
  useEffect(() => {
    try {
      if (localStorage.getItem(VERSION_SEEN_KEY)) return;
      if (!OLD_VERSION_KEYS.some((k) => localStorage.getItem(k) !== null)) return;
    } catch {
      return;
    }
    const t = setTimeout(() => useUI.getState().set({ versionOpen: true }), 1200);
    return () => clearTimeout(t);
  }, []);
  useReturnFocus(open);
  if (!open) return null;
  const close = closeVersionDialog;
  return (
    <>
      <div className="scrim" onClick={close} />
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="version-h" onKeyDown={onEscape(close)}>
        <div className="inline" style={{ justifyContent: "space-between" }}>
          <h2 id="version-h">Welcome to the new version</h2>
          <button type="button" className="iconbtn" aria-label="Close" onClick={close}><X size={20} /></button>
        </div>
        <p style={{ margin: 0 }}>
          The Size of Anything has been rebuilt with a cleaner map, faster search, true-size objects and a lot more.
          Prefer the way it was? The old version is still around.
        </p>
        <div className="btnrow">
          <button type="button" className="btn btn--primary" autoFocus onClick={close}>Explore the new version</button>
          <a className="btn" href={OLD_VERSION_URL} onClick={close}>Use the old version</a>
        </div>
        <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>Shapes you made in the old version stay there. You can come back here any time.</p>
      </div>
    </>
  );
}

export function ShareDialog() {
  const open = useUI((s) => s.shareOpen);
  const shapes = useShapes((s) => s.shapes);
  const [copied, setCopied] = useState(false);
  // However it closed (its X, the scrim, the back button), the next opening starts fresh.
  useEffect(() => {
    if (!open) setCopied(false);
  }, [open]);
  useReturnFocus(open);
  if (!open) return null;
  const url = shareUrl();
  const title = shareTitle();
  const close = () => {
    setCopied(false);
    useUI.getState().set({ shareOpen: false });
  };
  return (
    <>
      <div className="scrim" onClick={close} />
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="share-h" onKeyDown={onEscape(close)}>
        <div className="inline" style={{ justifyContent: "space-between" }}>
          <h2 id="share-h">Share this comparison</h2>
          <button type="button" className="iconbtn" aria-label="Close" onClick={close}><X size={20} /></button>
        </div>
        {shapes.length === 0 ? (
          <p className="muted">Add something to the map first, then share it.</p>
        ) : (
          <>
            <div className="share-card"><p>{title}</p></div>
            <div className="linkbox">
              <input readOnly value={url} aria-label="Share link" onFocus={(e) => e.target.select()} />
              <button type="button" className="btn btn--primary" onClick={async () => {
                try {
                  await navigator.clipboard.writeText(url);
                  // Once per opening: copying the same link again isn't another share.
                  if (!copied) track("share", { method: "copy_link", shape_count: shapes.length });
                  setCopied(true);
                  toast({ text: "Link copied" });
                } catch {
                  toast({ text: "Couldn't copy. Select the link and copy it yourself.", tone: "error" });
                }
              }}>{copied ? <Check size={18} /> : <Link size={18} />} <span key={copied ? "copied" : "copy"}>{copied ? "Copied" : "Copy link"}</span></button>
            </div>
            {"share" in navigator && (
              <button type="button" className="btn" onClick={() => navigator.share({ title, text: `${title} on The Size of Anything`, url }).then(() => track("share", { method: "share_sheet", shape_count: shapes.length })).catch(() => {})}>
                <Share2 size={18} /> Share with an app…
              </button>
            )}
            <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>The link holds every shape, where you put it and how it's rotated.</p>
          </>
        )}
      </div>
    </>
  );
}

export function Toasts() {
  const toasts = useToasts((s) => s.toasts);
  const desktop = useIsDesktop();
  // With the sheet at full height the buttons down the right are hidden, so messages can use the width.
  const wide = useUI((s) => s.sheetSnap === "full");
  return (
    <div className={`toasts${!desktop && wide ? " toasts--wide" : ""}`} style={{ bottom: desktop ? 28 : "calc(var(--sheet-h, 196px) + 14px)" }}>
      <StatsPrompt />
      {toasts.map((t) => (
        <div key={t.id} className={`toast${t.tone === "error" ? " toast--error" : ""}`} onMouseEnter={() => holdToast(t.id)} onMouseLeave={() => releaseToast(t.id)} onFocus={() => holdToast(t.id)} onBlur={() => releaseToast(t.id)}>
          <span>{t.text}</span>
          {t.action && (
            <button type="button" onClick={() => {
              t.action!.run();
              useToasts.getState().dismiss(t.id);
            }}>{t.action.label}</button>
          )}
          <button type="button" aria-label="Dismiss" onClick={() => useToasts.getState().dismiss(t.id)}><X size={16} /></button>
        </div>
      ))}
    </div>
  );
}

/** Open Settings with the usage-stats switch in view and focused. */
function openStatsSetting() {
  useUI.getState().set({ settingsOpen: true });
  // After the dialog renders (and its own autofocus on Close).
  requestAnimationFrame(() => {
    const el = document.getElementById("stats-switch");
    el?.scrollIntoView({ block: "nearest" });
    el?.focus();
  });
}

/**
 * The one-time "Count your visit?" for people in Europe (see src/analytics.ts).
 * Waits a moment after load, and steps aside while a dialog is open.
 */
function StatsPrompt() {
  const waiting = useStats((s) => s.prompt);
  const dialogOpen = useUI((s) => s.versionOpen || s.shareOpen || s.settingsOpen || s.helpPage !== null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setReady(true), 1500);
    return () => clearTimeout(t);
  }, []);
  if (!waiting || !ready || dialogOpen) return null;
  // The card vanishes on any answer, so a toast confirms it and points to where it can be changed.
  const choose = (c: "yes" | "no") => {
    useStats.getState().choose(c);
    toast({
      text: c === "yes" ? "Thanks! You can change this in Menu › Settings any time." : "Got it, your visit won't be counted.",
      action: { label: "Settings", run: openStatsSetting },
    });
  };
  return (
    <div className="toast toast--prompt" role="region" aria-labelledby="stats-h">
      <div className="toast__head">
        <h2 id="stats-h">Count your visit?</h2>
        {/* Closing counts as No thanks, as EU regulators and consent tools treat it. */}
        <button type="button" aria-label="Close (no thanks)" title="No thanks" onClick={() => choose("no")}><X size={16} /></button>
      </div>
      <p>Google Analytics shows me how the site gets used, never what you search for. It sets a cookie and is never used for ads.</p>
      <div className="toast__actions">
        <button type="button" onClick={() => choose("no")}>No thanks</button>
        <button type="button" onClick={() => choose("yes")}>Allow</button>
      </div>
    </div>
  );
}

export function LiveRegion() {
  const text = useUI((s) => s.announce);
  // The region stays put so screen readers keep listening; the text inside is replaced, not patched,
  // so a translated page announces the new message.
  return <div className="sr-only" aria-live="polite" role="status"><span key={text}>{text}</span></div>;
}

