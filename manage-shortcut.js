import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const uuid = 'clipboard-gnome-ng';
const shell = new Gio.Settings({schema_id: 'org.gnome.shell'});
const shortcuts = new Gio.Settings({schema_id: 'org.gnome.shell.keybindings'});
const key = 'toggle-message-tray';
const path = GLib.build_filenamev([GLib.get_user_config_dir(), 'clipboard-gnome']);
const file = Gio.File.new_for_path(GLib.build_filenamev([path, 'notification-shortcut.json']));
const privateFile = Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION;
const isSuperV = value => /^<(super|mod4)>v$/i.test(value);

function readSaved() {
    try {
        const [bytes] = file.load_bytes(null);
        return JSON.parse(new TextDecoder().decode(bytes.get_data()));
    } catch (error) {
        if (!error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
            throw error;
        return null;
    }
}

function writeSettings(settings, key, values) {
    if (!settings.set_strv(key, values))
        throw new Error(`Could not update ${key}.`);
    Gio.Settings.sync();
}

function claim() {
    const bindings = shortcuts.get_strv(key);
    const removed = bindings.flatMap((value, index) => isSuperV(value) ? [{value, index}] : []);
    if (!removed.length)
        return;

    if (!shortcuts.is_writable(key))
        throw new Error('Your GNOME settings do not allow changing the Notifications shortcut.');

    const remaining = bindings.filter(value => !isSuperV(value));
    if (!readSaved()) {
        if (GLib.mkdir_with_parents(path, 0o700) !== 0)
            throw new Error('Could not create a directory for the original shortcut.');
        const saved = {removed, remaining, wasDefault: shortcuts.get_user_value(key) === null};
        file.replace_contents(new TextEncoder().encode(JSON.stringify(saved)), null, false,
            privateFile, null);
    }
    writeSettings(shortcuts, key, remaining);
}

function restore() {
    const saved = readSaved();
    if (!saved)
        return;

    const current = shortcuts.get_strv(key);
    if (!current.some(isSuperV)) {
        if (!shortcuts.is_writable(key))
            throw new Error('Your GNOME settings do not allow restoring the Notifications shortcut.');
        const restored = [...current];
        for (const {value, index} of saved.removed)
            restored.splice(index, 0, value);

        const defaultValue = shortcuts.get_default_value(key).deepUnpack();
        if (saved.wasDefault && JSON.stringify(current) === JSON.stringify(saved.remaining) &&
            JSON.stringify(defaultValue) === JSON.stringify(restored)) {
            shortcuts.reset(key);
            Gio.Settings.sync();
        } else {
            writeSettings(shortcuts, key, restored);
        }
    }
    file.delete(null);
}

function setEnabled(enabled) {
    const enabledIds = shell.get_strv('enabled-extensions');
    const disabledIds = shell.get_strv('disabled-extensions');
    if (enabled && disabledIds.includes(uuid))
        writeSettings(shell, 'disabled-extensions', disabledIds.filter(id => id !== uuid));
    if (enabled && (!enabledIds.includes(uuid) || enabledIds.includes('clipboard-gnome@dhruv456'))) {
        const migrated = enabledIds.filter(id => id !== 'clipboard-gnome@dhruv456' && id !== uuid);
        writeSettings(shell, 'enabled-extensions', [...migrated, uuid]);
    }
    if (!enabled && enabledIds.includes(uuid))
        writeSettings(shell, 'enabled-extensions', enabledIds.filter(id => id !== uuid));
}

switch (ARGV[0]) {
case 'enable':
    claim();
    try {
        setEnabled(true);
    } catch (error) {
        restore();
        throw error;
    }
    break;
case 'disable':
    setEnabled(false);
    restore();
    break;
default:
    throw new Error('Expected enable or disable.');
}
