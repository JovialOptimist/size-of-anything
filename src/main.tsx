import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "@fontsource-variable/bricolage-grotesque";
import "./styles/app.css";
import App from "./App.tsx";
import { installTranslationGuard } from "./translationGuard";
import { initStats } from "./analytics";
import { removeOldOutlines } from "./geo/services";

installTranslationGuard();
initStats();
// Clear out-of-date cached outlines once the page has settled.
setTimeout(() => void removeOldOutlines(), 5000);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
