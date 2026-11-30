/**
 * The Size of Anything: pick up any place on Earth and drop it somewhere else at its true size.
 */
import { useEffect, useLayoutEffect, useState } from "react";
import MapView from "./map/MapView";
import Overlays from "./map/Overlays";
import ModeLayers from "./map/ModeLayers";
import Shell from "./ui/Shell";
import MapCredit from "./ui/MapCredit";
import { HelpDialog, SettingsDialog, VersionDialog, LiveRegion, MapControls, ShareDialog, Toasts } from "./ui/Chrome";
import { useKeyboard } from "./ui/keyboard";
import { installBackButton } from "./ui/backButton";
import { useIsDark } from "./state/settings";
import { placedGeometry, restoreSession, useShapes } from "./state/shapes";
import { fitGeometry, rememberView, restoreView } from "./map/mapCore";
import { track } from "./analytics";
import { loadFromUrl } from "./share/url";
import { ACCENT, ACCENT_PRESETS } from "./config";
import { toast } from "./state/toasts";

export default function App() {
  const isDark = useIsDark();
  const [ready, setReady] = useState(false);
  useKeyboard();
  useEffect(installBackButton, []);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = isDark ? "dark" : "light";
    root.style.setProperty("--accent-light", ACCENT_PRESETS[ACCENT].light);
    root.style.setProperty("--accent-dark", ACCENT_PRESETS[ACCENT].dark);
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", isDark ? "#171b20" : "#ffffff");
  }, [isDark]);

  useEffect(() => {
    if (!ready) return;
    (async () => {
      if (await loadFromUrl()) {
        track("open_shared_link", { shape_count: useShapes.getState().shapes.length });
        toast({ text: "Here's the comparison someone shared with you." });
      } else if (await restoreSession()) {
        // Pick up where they left off: the view they had, or failing that the newest shape.
        const shapes = useShapes.getState().shapes;
        if (!restoreView() && shapes.length) fitGeometry(placedGeometry(shapes[shapes.length - 1]), { animate: false });
      }
      rememberView();
    })();
  }, [ready]);

  return (
    <div className="app">
      <h1 className="sr-only">The Size of Anything</h1>
      <main>
        <MapView onReady={() => setReady(true)} />
        <MapCredit mapReady={ready} />
        {ready && <Overlays />}
        {ready && <ModeLayers />}
        <MapControls />
        <Shell />
      </main>
      <ShareDialog />
      <HelpDialog />
      <SettingsDialog />
      <VersionDialog />
      <Toasts />
      <LiveRegion />
    </div>
  );
}
