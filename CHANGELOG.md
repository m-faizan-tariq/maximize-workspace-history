# Changelog

All notable changes to this project are documented in this file.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
versioning follows the extension `version` in `metadata.json`.

## [5] - 2026-12-07

### Changed
- **Maximize-hop off by default** — `move-window-when-maximized` schema
  default changed from `true` to `false` (fullscreen-only by default).
  `move-window-when-fullscreen` remains default `true`; the maximize
  toggle remains available in `prefs.js` for opt-in re-enable. Schema
  recompiled with `glib-compile-schemas` and redeployed; the
  `extension.js` schema-missing fallback for this key is now also `false`.

## [4] - 2026-12-07

macOS-parity placement and correctness rewrite (audited against live GNOME 50
behaviour), preserving the TextSniper/Flameshot exclusion defaults.

### Changed
- **Adjacent insertion placement** — a maximized/fullscreen window now moves
  to the workspace immediately right of the current one; if that slot is
  occupied, a new workspace is appended and reordered adjacent
  (`append_new_workspace` + `reorder_workspace`), with a safe first-empty
  fallback. `placement` setting selects `adjacent` (default) or `first-empty`.
- **Workspace objects instead of integer indices** — origin workspaces are
  tracked as `Meta.Workspace` objects; returning resolves `ws.index()`
  dynamically and falls back safely when a workspace was removed or
  reordered. History is no longer deleted on a deferred return.
- **Close-while-fullscreen returns to the origin workspace** — both the
  maximize and fullscreen paths now activate the origin on close
  (null-guarded, and only when the closing window was the sole window on
  its workspace and the user has not already left it).
- **Single per-window 300 ms debounce** shared by `map` and `size-change`,
  cancelling the prior timeout on re-entry and on `disable()`. Handling is
  gated strictly on `FULLSCREEN`/`MAXIMIZE`/`UNFULLSCREEN`/`UNMAXIMIZE`
  plus an `is_maximized()` guard, so tiled windows are never yanked.
- Replaced the legacy `global.display.get_tracker()` with
  `Shell.WindowTracker.get_default().get_window_app(win)`.

### Added
- GSettings schema
  (`schemas/org.gnome.shell.extensions.maximize-workspace-history.gschema.xml`)
  with toggles: `move-window-when-fullscreen` (default true),
  `move-window-when-maximized` (default true), `return-on-close`
  (default true), `placement` (`adjacent`|`first-empty`, default
  `adjacent`), and `excluded-apps` (TextSniper/Flameshot preserved as
  defaults).
- GNOME 50 Adw `prefs.js` exposing the settings above.
- `settings-schema`/`version` fields in `metadata.json`.

## [3] - 2026-06-16

GNOME 50-compatible release with app exclusion (TextSniper/Flameshot).
