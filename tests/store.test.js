import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {HISTORY_LIMIT, TEXT_MIME, Store, textBytes, decodeText} from '../storage.js';

function assert(condition, message) {
    if (!condition)
        throw new Error(message);
}

const path = GLib.dir_make_tmp('clipboard-gnome-test-XXXXXX');
try {
    let store = new Store(path);
    const copy = text => store.capture(TEXT_MIME, textBytes(text));
    assert(copy('  ') && store.history[0].text === '  ', 'copied whitespace must be preserved');
    store.clearRecent();
    for (let i = 0; i < HISTORY_LIMIT; i++)
        copy(`Item ${i}`);
    const oldest = store.history.at(-1);
    store.togglePin(oldest.id);
    copy('New');
    assert(store.history.length === 10, 'history must have exactly ten slots');
    assert(store.history.some(entry => entry.id === oldest.id), 'the oldest pinned item must survive');
    assert(!store.history.some(entry => entry.text === 'Item 1'), 'the oldest unpinned item must be evicted');

    copy(oldest.text);
    assert(store.history[0].id === oldest.id && store.history[0].pinned,
        'recopying a pin must move it up while keeping its pin');
    assert(store.history.filter(entry => entry.id === oldest.id).length === 1, 'duplicates must not consume slots');
    for (const entry of store.history) {
        if (!entry.pinned)
            store.togglePin(entry.id);
    }
    assert(!copy('No space') && store.history.length === 10, 'all-pinned history must reject new entries');
    store.togglePin(store.history.at(-1).id);
    assert(copy('Space available') && store.history.length === 10, 'unpinning must permit eviction');
    store.clearRecent();
    assert(store.history.length === 9 && store.history.every(entry => entry.pinned), 'clear must preserve pins');

    const phone = store.saveSnippet(null, ' Work phone ', '+91 12345');
    const email = store.saveSnippet(null, 'Personal email', 'person@example.test');
    store.saveSnippet(null, 'Backup email', 'backup@example.test');
    assert(store.searchSnippets(' EMAIL ').length === 2, 'search must match names case-insensitively');
    store.saveSnippet(phone, 'Office phone', '+91 67890');
    assert(store.searchSnippets('67890')[0].name === 'Office phone', 'search must also match snippet values');

    const png = new GLib.Bytes(GLib.base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aT7cAAAAASUVORK5CYII='));
    assert(store.capture('image/png', png), 'a new PNG should occupy an open slot');
    const image = store.history[0];
    store.togglePin(image.id);
    assert(store.snippets.length === 3 && store.history.length === 10, 'snippets must have independent storage');

    store = new Store(path);
    assert(store.history[0].id === image.id && store.history[0].pinned, 'images and pins must reload');
    assert(store.payload(store.history[0]).equal(png), 'image clipboard bytes must round-trip');
    assert(decodeText(store.payload(store.snippets.find(entry => entry.id === email))) === 'person@example.test',
        'the restored snippet must have the original value');

    for (const file of [store.indexFile, store.imageFile(image)]) {
        const mode = file.query_info('unix::mode', Gio.FileQueryInfoFlags.NONE, null)
            .get_attribute_uint32('unix::mode');
        assert((mode & 0o777) === 0o600, 'saved clipboard files must be private');
    }

    const imageFile = store.imageFile(image);
    store.deleteHistory(image.id);
    store.deleteSnippet(email);
    assert(!imageFile.query_exists(null), 'deleting an image must also remove its file');
    store = new Store(path);
    assert(!store.snippets.some(entry => entry.id === email), 'snippet deletion must survive reload');
    assert(!store.history.some(entry => entry.id === image.id), 'history deletion must survive reload');
    print('Clipboard storage tests passed');
} finally {
    const directory = Gio.File.new_for_path(path);
    const files = directory.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
    try {
        for (let info = files.next_file(null); info; info = files.next_file(null))
            directory.get_child(info.get_name()).delete(null);
    } finally {
        files.close(null);
    }
    directory.delete(null);
}
