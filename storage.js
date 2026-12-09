import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export const HISTORY_LIMIT = 10;
export const TEXT_LIMIT = 256 * 1024;
export const IMAGE_LIMIT = 16 * 1024 * 1024;
export const TEXT_MIME = 'text/plain;charset=utf-8';
export const IMAGE_EXTENSIONS = new Map([
    ['image/png', 'png'],
    ['image/jpeg', 'jpg'],
    ['image/webp', 'webp'],
]);

const PRIVATE_FILE = Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', {fatal: true});
const digest = /^[a-f0-9]{64}$/;

export function textBytes(text) {
    return new GLib.Bytes(encoder.encode(text));
}

export function decodeText(bytes) {
    return decoder.decode(bytes.get_data());
}

function checksum(bytes) {
    return GLib.compute_checksum_for_bytes(GLib.ChecksumType.SHA256, bytes);
}

function validText(text) {
    return typeof text === 'string' && text.length > 0 &&
        !text.includes('\0') && textBytes(text).get_size() <= TEXT_LIMIT;
}

function fileBytes(file) {
    const [bytes] = file.load_bytes(null);
    return bytes;
}

function removeFile(file) {
    try {
        file.delete(null);
    } catch (error) {
        if (!error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
            console.warn(`clipboard-gnome-ng could not remove an unused image: ${error.message}`);
    }
}

export class Store {
    constructor(path = GLib.build_filenamev([GLib.get_user_data_dir(), 'clipboard-gnome'])) {
        // mkdir(0700) for the leaf, regardless of the user's usual umask.
        if (GLib.mkdir_with_parents(path, 0o700) !== 0)
            throw new Error('Could not create the clipboard storage directory');

        this.directory = Gio.File.new_for_path(path);
        this.directory.set_attribute_uint32('unix::mode', 0o700,
            Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
        this.indexFile = this.directory.get_child('entries.json');
        this._load();
    }

    get history() {
        return this.state.history;
    }

    get snippets() {
        return this.state.snippets;
    }

    imageFile(entry) {
        const extension = IMAGE_EXTENSIONS.get(entry.mime);
        if (!extension || !digest.test(entry.id))
            throw new Error('Invalid clipboard image');

        return this.directory.get_child(`${entry.id}.${extension}`);
    }

    payload(entry) {
        return entry.text === undefined ? fileBytes(this.imageFile(entry)) : textBytes(entry.text);
    }

    _load() {
        let state;
        try {
            state = JSON.parse(decodeText(fileBytes(this.indexFile)));
        } catch (error) {
            if (!error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
                throw error;

            state = {version: 1, history: [], snippets: []};
        }

        if (state.version !== 1 || !Array.isArray(state.history) || !Array.isArray(state.snippets))
            throw new Error('Unsupported clipboard storage format');

        const ids = new Set();
        const history = state.history.filter(entry => {
            if (!entry || !digest.test(entry.id) || typeof entry.pinned !== 'boolean' || ids.has(entry.id))
                return false;

            const valid = entry.mime === TEXT_MIME
                ? validText(entry.text)
                : IMAGE_EXTENSIONS.has(entry.mime) && entry.text === undefined &&
                    this.imageFile(entry).query_exists(null);
            if (valid)
                ids.add(entry.id);

            return valid;
        }).slice(0, HISTORY_LIMIT);
        const snippetIds = new Set();
        const snippets = state.snippets.filter(entry => {
            if (!entry || typeof entry.id !== 'string' || snippetIds.has(entry.id) ||
                typeof entry.name !== 'string' || !entry.name.trim() || entry.name.length > 100 ||
                !validText(entry.text))
                return false;

            snippetIds.add(entry.id);
            return true;
        });

        this.state = {version: 1, history, snippets};
        // Clean up images left by an interrupted write or removal. Unknown files are left alone.
        const inUse = new Set(history.filter(entry => entry.text === undefined)
            .map(entry => this.imageFile(entry).get_basename()));
        const files = this.directory.enumerate_children('standard::name',
            Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
        try {
            for (let file = files.next_file(null); file; file = files.next_file(null)) {
                const name = file.get_name();
                if (/^[a-f0-9]{64}\.(png|jpg|webp)$/.test(name) && !inUse.has(name))
                    removeFile(this.directory.get_child(name));
            }
        } finally {
            files.close(null);
        }
    }

    _write(history, snippets = this.snippets) {
        const next = {version: 1, history, snippets};
        this.indexFile.replace_contents(encoder.encode(JSON.stringify(next)), null, false,
            PRIVATE_FILE, null);

        const previous = this.history;
        this.state = next;
        for (const entry of previous) {
            if (entry.text === undefined && !history.some(item => item.id === entry.id))
                removeFile(this.imageFile(entry));
        }
    }

    capture(mime, bytes) {
        const id = checksum(bytes);
        const previous = this.history.find(entry => entry.id === id);
        if (previous) {
            if (this.history[0] === previous)
                return false;

            this._write([previous, ...this.history.filter(entry => entry !== previous)]);
            return true;
        }

        let history = this.history;
        if (history.length === HISTORY_LIMIT) {
            const evict = history.findLastIndex(entry => !entry.pinned);
            if (evict < 0)
                return false;

            history = history.filter((_entry, index) => index !== evict);
        }

        const entry = {id, mime, pinned: false};
        let image;
        if (mime === TEXT_MIME) {
            entry.text = decodeText(bytes);
            if (!validText(entry.text))
                return false;
        } else if (IMAGE_EXTENSIONS.has(mime) && bytes.get_size() > 0 && bytes.get_size() <= IMAGE_LIMIT) {
            image = this.imageFile(entry);
            image.replace_contents(bytes.get_data(), null, false, PRIVATE_FILE, null);
        } else {
            return false;
        }

        try {
            this._write([entry, ...history]);
        } catch (error) {
            if (image)
                removeFile(image);
            throw error;
        }
        return true;
    }

    togglePin(id) {
        this._write(this.history.map(entry => entry.id === id
            ? {...entry, pinned: !entry.pinned}
            : entry));
    }

    deleteHistory(id) {
        this._write(this.history.filter(entry => entry.id !== id));
    }

    clearRecent() {
        this._write(this.history.filter(entry => entry.pinned));
    }

    saveSnippet(id, name, text) {
        name = name.trim();
        if (!name || name.length > 100 || !validText(text))
            throw new Error('Enter a name (up to 100 characters) and text (up to 256 KB).');

        const entry = {id: id ?? GLib.uuid_string_random(), name, text};
        const snippets = id
            ? this.snippets.map(item => item.id === id ? entry : item)
            : [entry, ...this.snippets];
        this._write(this.history, snippets);
        return entry.id;
    }

    deleteSnippet(id) {
        this._write(this.history, this.snippets.filter(entry => entry.id !== id));
    }

    searchSnippets(query) {
        const filter = query.trim().toLowerCase();
        return this.snippets.filter(({name, text}) =>
            name.toLowerCase().includes(filter) || text.toLowerCase().includes(filter));
    }
}
