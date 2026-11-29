# Theming

The site has a light and a dark theme. People pick one in **Menu › Settings › Appearance**: Light, Dark or Auto (follow the device).

## How the theme is applied

- The choice is saved with the other settings in `localStorage` (`soa-settings-v2`, see `src/state/settings.ts`).
- A small script in `index.html` reads it before the page draws and sets `data-theme="light"` or `data-theme="dark"` on `<html>`, so there's no flash of the wrong theme.
- `src/App.tsx` keeps `data-theme` in step after that (including Auto following the device), sets the accent colour, and updates the browser's `theme-color`.
- `public/404.html` has its own copy of the same script and colours.

## Colours

All colours are CSS custom properties at the top of `src/styles/app.css`: `:root` holds the light values and `:root[data-theme="dark"]` the dark ones. Components use the tokens, never raw colours, so both themes follow automatically.

| Token | Used for |
|---|---|
| `--bg` | The page behind everything |
| `--panel` | Panels: the phone sheet, the desktop panel, full-screen search, dialogs, the menu and the Layers card. Tinted in light mode |
| `--control`, `--control-hover` | Controls on a panel: the search box, buttons, chips, fields, cards, settings groups, a highlighted row. White in light mode |
| `--track` | Behind a segmented control's options, and an off switch |
| `--surface`, `--surface-2`, `--surface-3` | Things that float over the map (map buttons, pin labels, the shape toolbar, messages) and their hover states |
| `--text`, `--text-muted` | Text |
| `--border`, `--border-strong` | Lines and outlines |
| `--accent`, `--accent-strong`, `--on-accent` | The accent colour, a darker (or lighter, in dark mode) version for text, and text on the accent |
| `--danger`, `--success` | Errors and success |
| `--scrim`, `--shadow-1` to `--shadow-3` | The backdrop behind dialogs, and shadows |

In light mode, panels are tinted and the controls on them are white. In dark mode, panels are the darker surface and controls are one step lighter.

## Accent colour

The accent is a developer setting: `ACCENT` in `src/config.ts` picks one of the presets in `ACCENT_PRESETS` (blue, purple, teal, rose or ink), each with a light and a dark value. It only affects panels and controls, never the map.

## The map

The map has its own styles, also in `src/config.ts` (`BASEMAPS.light` and `BASEMAPS.dark`). `src/map/MapView.tsx` uses the dark style in dark mode, and with satellite imagery, so shapes and labels stay readable.

## Adding something themed

1. Use the tokens above. If nothing fits, add a token to both `:root` and `:root[data-theme="dark"]`.
2. Check it in both themes (Settings › Appearance, or set `data-theme` on `<html>` in the browser's dev tools).
