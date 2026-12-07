import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import Meta from 'gi://Meta';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';

const DEBOUNCE_MS = 300;
const DEFAULT_EXCLUDED_APPS = [
    'text-sniper',
    'text-sniper.desktop',
    'flameshot',
    'text-sniper-tray',
];

export default class MaximizeWorkspaceHistory extends Extension {
    constructor(args) {
        super(args);
        // Window id -> Meta.Workspace the window was moved FROM (origin object,
        // not an integer index, so reorders/insertions/removals stay safe).
        this._oldWorkspaces = new Map();   // maximized-origin workspaces
        this._fullScreenApps = new Map();  // fullscreen-origin workspaces
        this._pendingTimeouts = new Map(); // window id -> GLib source id (single debounce)
        this._settings = null;
        try {
            this._settings = this.getSettings();
        } catch (e) {
            this._settings = null; // schema missing: fall back to built-in defaults
        }
    }

    // ---- settings helpers (live-read; defaults mirror the GSettings schema) ----

    _getBool(key, fallback) {
        try {
            return this._settings ? this._settings.get_boolean(key) : fallback;
        } catch (e) {
            return fallback;
        }
    }

    _getString(key, fallback) {
        try {
            return this._settings ? this._settings.get_string(key) : fallback;
        } catch (e) {
            return fallback;
        }
    }

    _getExcludedAppsLower() {
        try {
            if (this._settings)
                return this._settings.get_strv('excluded-apps').map(s => s.toLowerCase());
        } catch (e) {
            // fall through to defaults
        }
        return DEFAULT_EXCLUDED_APPS.map(s => s.toLowerCase());
    }

    // ---- GNOME 49+ compatibility helpers ----

    _isWindowMaximized(win) {
        if (typeof win.is_maximized === 'function')
            return win.is_maximized();
        if (typeof win.get_maximized === 'function')
            return win.get_maximized() === Meta.MaximizeFlags.BOTH;
        return false;
    }

    _isWindowFullscreen(win) {
        return typeof win.is_fullscreen === 'function' ? win.is_fullscreen() : false;
    }

    enable() {
        global.window_manager.connectObject(
            'map', (_, act) => {
                const win = act?.meta_window;
                if (!win)
                    return;
                if (this._isWindowFullscreen(win))
                    this._scheduleCheck(win, Meta.SizeChange.FULLSCREEN);
                else if (this._isWindowMaximized(win))
                    this._scheduleCheck(win, Meta.SizeChange.MAXIMIZE);
            },
            'size-change', (_, act, change) => {
                const win = act?.meta_window;
                if (!win)
                    return;
                // Strict gate: only these four transitions are ever considered.
                if (change !== Meta.SizeChange.FULLSCREEN &&
                    change !== Meta.SizeChange.MAXIMIZE &&
                    change !== Meta.SizeChange.UNFULLSCREEN &&
                    change !== Meta.SizeChange.UNMAXIMIZE)
                    return;
                this._scheduleCheck(win, change);
            },
            'destroy', (_, act) => {
                this._handleWindowClose(act);
            },
            this // connectObject auto-disconnects on disable()
        );
    }

    disable() {
        global.window_manager.disconnectObject(this);
        // Cancel every pending debounce so nothing fires after disable.
        for (const timeoutId of this._pendingTimeouts.values())
            GLib.source_remove(timeoutId);
        this._pendingTimeouts.clear();
        this._oldWorkspaces.clear();
        this._fullScreenApps.clear();
    }

    // Single per-window 300ms debounce shared by 'map' and 'size-change':
    // re-entry cancels the prior timeout for that window.
    _scheduleCheck(win, change) {
        const id = win.get_id();
        const existing = this._pendingTimeouts.get(id);
        if (existing !== undefined) {
            GLib.source_remove(existing);
            this._pendingTimeouts.delete(id);
        }
        const timeoutId = GLib.timeout_add(GLib.PRIORITY_LOW, DEBOUNCE_MS, () => {
            if (this._pendingTimeouts.get(id) === timeoutId)
                this._pendingTimeouts.delete(id);
            this._check(win, change);
            return GLib.SOURCE_REMOVE;
        });
        this._pendingTimeouts.set(id, timeoutId);
    }

    _otherWindows(win, workspace) {
        return workspace.list_windows()
            .filter(w => w !== win && !w.is_always_on_all_workspaces() &&
                         w.get_monitor() === win.get_monitor());
    }

    _moveWindowTo(win, workspace) {
        win.change_workspace(workspace);
        workspace.activate(global.get_current_time());
    }

    // Resolve a stored Meta.Workspace object to the workspace to return to.
    // Reordered workspaces report their live index(); removed workspaces
    // resolve to null and we fall back to the workspace before the current
    // one (never the current workspace itself).
    _resolveOriginWorkspace(manager, originWs, win) {
        if (originWs) {
            let idx = -1;
            try {
                idx = originWs.index();
            } catch (e) {
                idx = -1;
            }
            if (idx >= 0) {
                const found = manager.get_workspace_by_index(idx);
                if (found === originWs)
                    return found;
            }
        }
        const current = win.get_workspace();
        if (!current)
            return null;
        const fallback = manager.get_workspace_by_index(Math.max(0, current.index() - 1));
        return (fallback && fallback !== current) ? fallback : null;
    }

    _firstEmptyWorkspaceIndex(manager, win) {
        const n = manager.get_n_workspaces();
        let lastworkspace = n - 1;
        for (let i = 0; i < lastworkspace; ++i) {
            const workspace = manager.get_workspace_by_index(i);
            if (!workspace)
                continue;
            if (this._otherWindows(win, workspace).length < 1)
                return i;
        }
        if (lastworkspace < 1)
            lastworkspace = 1;
        return lastworkspace;
    }

    _pickTargetWorkspace(manager, win, currentWs) {
        const placement = this._getString('placement', 'adjacent');
        if (placement === 'adjacent') {
            const idx = currentWs.index();
            const next = manager.get_workspace_by_index(idx + 1);
            if (next && this._otherWindows(win, next).length === 0)
                return next;
            // No free workspace immediately right: append a new one and
            // reorder it adjacent (current + 1), with a safe fallback.
            try {
                const newWs = manager.append_new_workspace(false, global.get_current_time());
                if (newWs) {
                    try {
                        manager.reorder_workspace(newWs, idx + 1);
                    } catch (e) {
                        // Keep the appended workspace even if reorder failed.
                    }
                    return newWs;
                }
            } catch (e) {
                // Fall through to first-empty below.
            }
        }
        return manager.get_workspace_by_index(this._firstEmptyWorkspaceIndex(manager, win));
    }

    _isExcluded(win) {
        const excluded = this._getExcludedAppsLower();
        const wmClass = win.get_wm_class();
        if (wmClass && excluded.includes(wmClass.toLowerCase()))
            return true;
        try {
            const app = Shell.WindowTracker.get_default().get_window_app(win);
            if (app && excluded.includes(app.get_id().toLowerCase()))
                return true;
        } catch (e) {
            // Silently continue if app lookup fails.
        }
        return false;
    }

    _check(win, change) {
        if (!win || win.window_type !== Meta.WindowType.NORMAL)
            return;
        if (this._isExcluded(win))
            return;

        const display = win.get_display();
        if (!display)
            return;
        const manager = display.get_workspace_manager();
        if (!manager)
            return;
        const currentWs = win.get_workspace();
        if (!currentWs)
            return;

        const id = win.get_id();
        const others = this._otherWindows(win, currentWs);

        // ---- Return paths ----
        if (change === Meta.SizeChange.UNFULLSCREEN ||
            change === Meta.SizeChange.UNMAXIMIZE) {
            const hasFs = this._fullScreenApps.has(id);
            const hasOld = this._oldWorkspaces.has(id);
            if (!hasFs && !hasOld)
                return;
            const origin = hasFs ? this._fullScreenApps.get(id)
                                 : this._oldWorkspaces.get(id);
            if (others.length === 0) {
                const dest = this._resolveOriginWorkspace(manager, origin, win);
                if (dest && dest !== currentWs)
                    this._moveWindowTo(win, dest);
                // Successful return (or nowhere safe to go): clear history.
                this._fullScreenApps.delete(id);
                this._oldWorkspaces.delete(id);
            }
            // Others present: stay put and KEEP history; it is cleared on
            // close instead of being deleted on this deferral.
            return;
        }

        // ---- Placement paths (strictly gated) ----
        if (change === Meta.SizeChange.FULLSCREEN) {
            if (!this._getBool('move-window-when-fullscreen', true))
                return;
        } else if (change === Meta.SizeChange.MAXIMIZE) {
            if (!this._getBool('move-window-when-maximized', false))
                return;
            // Tiled windows (full-area tiles without the Meta maximize bit)
            // must never be yanked to a new workspace.
            if (!this._isWindowMaximized(win))
                return;
        } else {
            return; // MOVE/RESIZE/etc. are never placement triggers.
        }

        // Already placed: preserve the original origin object (the map +
        // size-change race must not overwrite it with the post-hop index).
        if (this._fullScreenApps.has(id) || this._oldWorkspaces.has(id))
            return;

        if (others.length < 1)
            return; // Already alone on this workspace: no hop needed.

        const target = this._pickTargetWorkspace(manager, win, currentWs);
        if (!target || target === currentWs)
            return;

        if (change === Meta.SizeChange.FULLSCREEN)
            this._fullScreenApps.set(id, currentWs);
        else
            this._oldWorkspaces.set(id, currentWs);

        this._moveWindowTo(win, target);
    }

    _handleWindowClose(act) {
        const win = act?.meta_window;
        if (!win)
            return;
        const id = win.get_id();

        const hasFs = this._fullScreenApps.has(id);
        const hasOld = this._oldWorkspaces.has(id);
        const origin = hasFs ? this._fullScreenApps.get(id)
                             : this._oldWorkspaces.get(id);
        this._fullScreenApps.delete(id);
        this._oldWorkspaces.delete(id);

        const pending = this._pendingTimeouts.get(id);
        if (pending !== undefined) {
            GLib.source_remove(pending);
            this._pendingTimeouts.delete(id);
        }

        if (!hasFs && !hasOld)
            return;
        if (!this._getBool('return-on-close', true))
            return;

        try {
            const display = win.get_display();
            if (!display)
                return;
            const manager = display.get_workspace_manager();
            const currentWs = win.get_workspace();
            if (!currentWs)
                return;
            // Only return when the closing window was the sole window on
            // its workspace...
            if (this._otherWindows(win, currentWs).length > 0)
                return;
            // ...and the user has not already left that workspace.
            const activeWs = manager.get_active_workspace();
            if (activeWs && activeWs !== currentWs)
                return;
            const dest = this._resolveOriginWorkspace(manager, origin, win);
            if (dest && dest !== currentWs)
                dest.activate(global.get_current_time());
        } catch (e) {
            // Window/workspace already gone: nothing safe to activate.
        }
    }
}
