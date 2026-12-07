import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/extension.js';

export default class MaximizeWorkspaceHistoryPrefs extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();

        const page = new Adw.PreferencesPage({
            title: 'Behavior',
            icon_name: 'preferences-system-symbolic',
        });
        window.add(page);

        const group = new Adw.PreferencesGroup({
            title: 'Workspace placement',
            description: 'Applies when a maximized/fullscreen window shares its workspace with other windows.',
        });
        page.add(group);

        const fsRow = new Adw.SwitchRow({
            title: 'Move window when fullscreen',
            subtitle: 'Move a window that becomes fullscreen to its own workspace',
        });
        group.add(fsRow);
        settings.bind('move-window-when-fullscreen', fsRow, 'active', Gio.SettingsBindFlags.DEFAULT);

        const maxRow = new Adw.SwitchRow({
            title: 'Move window when maximized',
            subtitle: 'Move a maximized window to its own workspace',
        });
        group.add(maxRow);
        settings.bind('move-window-when-maximized', maxRow, 'active', Gio.SettingsBindFlags.DEFAULT);

        const returnRow = new Adw.SwitchRow({
            title: 'Return on close',
            subtitle: 'Return to the origin workspace when the moved window is closed',
        });
        group.add(returnRow);
        settings.bind('return-on-close', returnRow, 'active', Gio.SettingsBindFlags.DEFAULT);

        const placementRow = new Adw.ComboRow({
            title: 'Placement',
            subtitle: 'Where the new workspace is placed',
            model: new Gtk.StringList({
                strings: ['adjacent', 'first-empty'],
            }),
        });
        group.add(placementRow);

        const placementIndex = settings.get_string('placement') === 'first-empty' ? 1 : 0;
        placementRow.selected = placementIndex;
        placementRow.connect('notify::selected', () => {
            settings.set_string('placement', placementRow.selected === 1 ? 'first-empty' : 'adjacent');
        });
        settings.connect('changed::placement', () => {
            const idx = settings.get_string('placement') === 'first-empty' ? 1 : 0;
            if (placementRow.selected !== idx)
                placementRow.selected = idx;
        });

        const excludedRow = new Adw.EntryRow({
            title: 'Excluded apps',
            text: settings.get_strv('excluded-apps').join(', '),
        });
        group.add(excludedRow);
        excludedRow.connect('apply', () => {
            const apps = excludedRow.text
                .split(',')
                .map(s => s.trim())
                .filter(s => s.length > 0);
            settings.set_strv('excluded-apps', apps);
        });
        settings.connect('changed::excluded-apps', () => {
            excludedRow.text = settings.get_strv('excluded-apps').join(', ');
        });
    }
}
