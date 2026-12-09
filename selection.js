import Gio from 'gi://Gio';
import Meta from 'gi://Meta';

import {IMAGE_EXTENSIONS, IMAGE_LIMIT, TEXT_LIMIT, TEXT_MIME} from './storage.js';

const CLIPBOARD = Meta.SelectionType.SELECTION_CLIPBOARD;
const TEXT_TYPES = [TEXT_MIME, 'text/plain;charset=UTF-8', 'UTF8_STRING', 'text/plain'];
const SENSITIVE_TYPES = new Set(['application/x-kde-passwordmanagerhint',
    'x-kde-passwordmanagerhint', 'application/x-keepassxc-browser']);

export class ClipboardSelection {
    constructor(selection, onCapture, canCapture) {
        this.selection = selection;
        this.onCapture = onCapture;
        this.canCapture = canCapture;
        this.signal = selection.connect('owner-changed', (_selection, type, owner) => {
            if (type === CLIPBOARD)
                this._ownerChanged(owner);
        });
    }

    _ownerChanged(owner) {
        this.cancel();
        if (owner && owner === this.owned)
            return;

        this.owned = null;
        if (!owner || !this.canCapture())
            return;

        const types = owner.get_mimetypes();
        if (types.some(type => SENSITIVE_TYPES.has(type.toLowerCase())))
            return;

        const image = [...IMAGE_EXTENSIONS.keys()].find(type => types.includes(type));
        const sourceType = image ?? TEXT_TYPES.find(type => types.includes(type));
        if (!sourceType)
            return;

        const limit = image ? IMAGE_LIMIT : TEXT_LIMIT;
        const pending = new Gio.Cancellable();
        this.pending = pending;
        const stream = Gio.MemoryOutputStream.new_resizable();
        this.selection.transfer_async(CLIPBOARD, sourceType, limit + 1, stream,
            pending, (selection, result) => {
                try {
                    selection.transfer_finish(result);
                    if (this.pending !== pending || !this.canCapture())
                        return;

                    if (!stream.is_closed())
                        stream.close(null);
                    const bytes = stream.steal_as_bytes();
                    if (bytes.get_size() > 0 && bytes.get_size() <= limit)
                        this.onCapture(image ?? TEXT_MIME, bytes);
                } catch (error) {
                    if (!pending.is_cancelled())
                        console.warn(`clipboard-gnome-ng skipped a clipboard entry: ${error.message}`);
                } finally {
                    if (this.pending === pending)
                        this.pending = null;
                }
            });
    }

    set(mime, bytes) {
        const source = Meta.SelectionSourceMemory.new(mime, bytes);
        if (!source)
            throw new Error('Could not restore clipboard data');

        this.owned = source;
        this.selection.set_owner(CLIPBOARD, source);
        return source;
    }

    cancel() {
        this.pending?.cancel();
        this.pending = null;
    }

    destroy() {
        this.selection.disconnect(this.signal);
        this.cancel();
        this.owned = null;
    }
}
