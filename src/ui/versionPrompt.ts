import { useUI } from "../state/ui";

/** Set once the "new version" dialog has been closed, so it doesn't show on its own again. */
export const VERSION_SEEN_KEY = "soa-version-prompt-seen";

/** Close the "new version" dialog for good (its X, its buttons, or the back button). */
export function closeVersionDialog() {
  try {
    localStorage.setItem(VERSION_SEEN_KEY, "1");
  } catch {
    /* ignore */
  }
  useUI.getState().set({ versionOpen: false });
}
