/** Whether keyboard shortcuts use ⌘ (Apple keyboards) rather than Ctrl. */
export const IS_MAC =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad|iPod/.test((navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform || navigator.platform || navigator.userAgent);

/** The shortcut modifier key as shown on the keyboard: "⌘" or "Ctrl". */
export const MOD_KEY = IS_MAC ? "⌘" : "Ctrl";
