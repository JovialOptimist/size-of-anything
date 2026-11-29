import { create } from "zustand";
import type { PlaceResult } from "../geo/services";

export type Route =
  | { name: "home" }
  | { name: "search" }
  | { name: "detail"; id: string }
  | { name: "create" }
  | { name: "objects" }
  | { name: "pick" }
  | { name: "draw" };

export type HelpPage = "help" | "about" | "feedback";

export type Mode = "browse" | "pick" | "draw-lasso" | "draw-points";

export type SheetSnap = "peek" | "half" | "full";

/** How tall the phone sheet opens for each page. */
export const SNAP_FOR: Record<Route["name"], SheetSnap> = {
  home: "peek", search: "full", detail: "half", create: "half", objects: "full", pick: "half", draw: "peek",
};

export interface RecentItem extends PlaceResult {
  area?: number;
}

interface UIState {
  stack: Route[];
  mode: Mode;
  shareOpen: boolean;
  layersOpen: boolean;
  /** The site menu under the Menu button (help, about, feedback, settings…). */
  menuOpen: boolean;
  /** The Settings dialog. */
  settingsOpen: boolean;
  /** Which reading dialog is open, if any: How it works, About or Send feedback (each opens from the menu). */
  helpPage: HelpPage | null;
  /** The "new version / old version" dialog. */
  versionOpen: boolean;
  sheetSnap: SheetSnap;
  /** Home's smallest sheet height on phones: the handle and the search box, measured by HomeView. */
  homePeek: number;
  announce: string;
  recent: RecentItem[];
  go: (r: Route) => void;
  back: () => void;
  home: () => void;
  setMode: (m: Mode) => void;
  set: (patch: Partial<Omit<UIState, "go" | "back" | "home" | "setMode" | "set" | "pushRecent">>) => void;
  pushRecent: (r: RecentItem) => void;
}

const loadRecent = (): RecentItem[] => {
  try {
    return JSON.parse(localStorage.getItem("soa-recent") || "[]");
  } catch {
    return [];
  }
};

/**
 * A new stack, and the sheet height that goes with its page. The height is set here, in the same
 * update, so anything that moves the map straight after navigating already knows how much of the
 * map the sheet will cover. Staying on the same kind of page keeps whatever height the person chose.
 */
const withStack = (s: UIState, stack: Route[]) => {
  const was = s.stack[s.stack.length - 1].name;
  const now = stack[stack.length - 1].name;
  return was === now ? { stack } : { stack, sheetSnap: SNAP_FOR[now] };
};

export const useUI = create<UIState>((set, get) => ({
  stack: [{ name: "home" }],
  mode: "browse",
  shareOpen: false,
  layersOpen: false,
  menuOpen: false,
  settingsOpen: false,
  helpPage: null,
  versionOpen: false,
  sheetSnap: "peek",
  homePeek: 106,
  announce: "",
  recent: loadRecent(),
  go: (r) => set((s) => (s.stack[s.stack.length - 1].name === r.name && r.name !== "detail" ? {} : withStack(s, [...s.stack.filter((x) => x.name !== r.name || r.name === "home"), r]))),
  back: () => set((s) => (s.stack.length > 1 ? withStack(s, s.stack.slice(0, -1)) : {})),
  home: () => set((s) => withStack(s, [{ name: "home" }])),
  setMode: (m) => set({ mode: m }),
  set: (patch) => set(patch),
  pushRecent: (r) => {
    const next = [r, ...get().recent.filter((x) => x.key !== r.key)].slice(0, 12);
    set({ recent: next });
    try {
      localStorage.setItem("soa-recent", JSON.stringify(next));
    } catch {
      /* storage unavailable */
    }
  },
}));

export const currentRoute = (s: { stack: Route[] }) => s.stack[s.stack.length - 1];

export function announce(text: string) {
  useUI.setState({ announce: "" });
  setTimeout(() => useUI.setState({ announce: text }), 30);
}
