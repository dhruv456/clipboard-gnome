import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {Picker} from './picker.js';
import {ClipboardSelection} from './selection.js';
import {Store, TEXT_MIME} from './storage.js';

const KEYBINDING = 'clipboard-gnome-open';
const TERMINALS = new Set([
    'org.gnome.ptyxis', 'ptyxis', 'org.gnome.console', 'kgx',
    'org.gnome.terminal', 'gnome-terminal', 'gnome-terminal-server',
    'org.kde.konsole', 'konsole', 'com.raggesilver.blackbox',
    'alacritty', 'com.mitchellh.ghostty', 'ghostty', 'foot',
    'mate-terminal', 'xfce4-terminal', 'terminator', 'tilix',
]);
const HELD_MODIFIERS = Clutter.ModifierType.SHIFT_MASK |
    Clutter.ModifierType.CONTROL_MASK | Clutter.ModifierType.MOD1_MASK |
    Clutter.ModifierType.MOD4_MASK | Clutter.ModifierType.SUPER_MASK |
    Clutter.ModifierType.META_MASK | Clutter.ModifierType.HYPER_MASK;

function terminal(window) {
    const appId = Shell.WindowTracker.get_default().get_window_app(window)?.get_id();
    return [appId, window.get_wm_class(), window.get_wm_class_instance()]
        .some(name => name && TERMINALS.has(name.toLowerCase().replace(/\.desktop$/, '')));
}

export default class ClipboardGnomeExtension extends Extension {
    enable() {
        try {
            this.store = new Store();
            this.clipboard = new ClipboardSelection(global.display.get_selection(),
                (type, bytes) => {
                    if (this.store.capture(type, bytes))
                        this.picker?.refresh();
                }, () => this._unlocked());
            this.sessionSignal = Main.sessionMode.connect('updated', () => {
                if (!this._unlocked()) {
                    this.picker?.close();
                    this.clipboard.cancel();
                    this._cancelPaste();
                }
            });
            this.settings = this.getSettings();
            this.binding = Main.wm.addKeybinding(KEYBINDING, this.settings,
                Meta.KeyBindingFlags.IGNORE_AUTOREPEAT, Shell.ActionMode.NORMAL,
                () => this._toggle());
            if (this.binding === Meta.KeyBindingAction.NONE)
                throw new Error('Could not register the clipboard-gnome-ng shortcut');
        } catch (error) {
            this.disable();
            throw error;
        }
    }

    disable() {
        if (this.binding)
            Main.wm.removeKeybinding(KEYBINDING);
        this.binding = null;
        this.settings = null;
        if (this.sessionSignal)
            Main.sessionMode.disconnect(this.sessionSignal);
        this.sessionSignal = null;
        this._cancelPaste();
        this.picker?.close();
        this.picker = null;
        this.clipboard?.destroy();
        this.clipboard = null;
        this.store = null;
        this.keyboard = null;
    }

    _unlocked() {
        return !Main.sessionMode.isLocked && !Main.sessionMode.isGreeter;
    }

    _toggle() {
        if (this.picker) {
            this.picker.close();
            return;
        }
        if (!this._unlocked())
            return;

        this._cancelPaste();
        const target = global.display.get_focus_window();
        const picker = new Picker(this.store, (entry, copyOnly) => this._use(entry, copyOnly, target));
        this.picker = picker;
        picker.connect('closed', () => (this.picker = null));
        if (!picker.open()) {
            this.picker = null;
            picker.destroy();
        }
    }

    _use(entry, copyOnly, target) {
        let source;
        try {
            source = this.clipboard.set(entry.mime ?? TEXT_MIME, this.store.payload(entry));
        } catch (error) {
            Main.notify('clipboard-gnome-ng', `Could not load the item: ${error.message}`);
            return;
        }
        this.picker.close();
        if (copyOnly)
            return;

        if (target)
            this._queuePaste(source, target);
        else
            this._manualPaste();
    }

    _queuePaste(source, target) {
        const deadline = GLib.get_monotonic_time() + 500000;
        // Closing the modal returns keyboard focus on the next compositor frame.
        this.pasteFocusSignal = global.display.connect('notify::focus-window', () => {
            const focused = global.display.get_focus_window();
            if (focused && focused !== target) {
                this._cancelPaste();
                this._manualPaste();
            }
        });
        this.pasteTimeout = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 25, () => {
            const focused = global.display.get_focus_window();
            const held = global.get_pointer()[2] & HELD_MODIFIERS;
            const ready = focused === target && !held && Main.actionMode === Shell.ActionMode.NORMAL;
            if (this.clipboard.owned === source && this._unlocked() &&
                (!focused || focused === target) && !ready && GLib.get_monotonic_time() < deadline)
                return GLib.SOURCE_CONTINUE;

            this.pasteTimeout = null;
            this._cancelPaste();
            if (this.clipboard.owned !== source || !this._unlocked())
                return GLib.SOURCE_REMOVE;

            try {
                if (ready)
                    this._paste(target);
                else
                    this._manualPaste();
            } catch (error) {
                console.warn(`clipboard-gnome-ng could not send the paste shortcut: ${error.message}`);
                this._manualPaste();
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _paste(target) {
        this.keyboard ??= Clutter.get_default_backend().get_default_seat()
            .create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        const keys = [Clutter.KEY_Control_L];
        if (terminal(target))
            keys.push(Clutter.KEY_Shift_L);
        keys.push(Clutter.KEY_v);

        const pressed = [];
        try {
            for (const key of keys) {
                this.keyboard.notify_keyval(Clutter.CURRENT_TIME, key, Clutter.KeyState.PRESSED);
                pressed.push(key);
            }
        } finally {
            for (const key of pressed.reverse())
                this.keyboard.notify_keyval(Clutter.CURRENT_TIME, key, Clutter.KeyState.RELEASED);
        }
    }

    _cancelPaste() {
        if (this.pasteTimeout)
            GLib.Source.remove(this.pasteTimeout);
        this.pasteTimeout = null;

        if (this.pasteFocusSignal)
            global.display.disconnect(this.pasteFocusSignal);
        this.pasteFocusSignal = null;
    }

    _manualPaste() {
        Main.notify('clipboard-gnome-ng', 'Item copied. Use your app’s paste shortcut to insert it.');
    }
}
