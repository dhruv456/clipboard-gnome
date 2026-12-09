import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';

import {HISTORY_LIMIT} from './storage.js';

function button(label, action, style = 'clipboard-gnome-button') {
    const actor = new St.Button({label, style_class: style, can_focus: true});
    actor.connect('clicked', action);
    return actor;
}

function iconButton(icon, label, action) {
    const actor = new St.Button({
        child: new St.Icon({icon_name: icon, icon_size: 16}),
        style_class: 'clipboard-gnome-icon',
        accessible_name: label,
        can_focus: true,
    });
    actor.connect('clicked', action);
    return actor;
}

function clear(actor) {
    actor.destroy_all_children();
}

function label(text, style) {
    return new St.Label({text, style_class: style});
}

function preview(text) {
    return text.replace(/\s+/g, ' ').trim();
}

export const Picker = GObject.registerClass(
class ClipboardGnomePicker extends ModalDialog.ModalDialog {
    _init(store, useEntry) {
        super._init({styleClass: 'clipboard-gnome-dialog', shouldFadeOut: false});
        this.buttonLayout.hide();
        this.store = store;
        this.useEntry = useEntry;
        this.tab = 'history';
        this.rows = [];
        this.index = -1;

        this.root = new St.BoxLayout({vertical: true, style_class: 'clipboard-gnome-root'});
        this.contentLayout.add_child(this.root);
        const header = new St.BoxLayout({style_class: 'clipboard-gnome-header'});
        header.add_child(new St.Label({
            text: 'Clipboard', style_class: 'clipboard-gnome-title',
            x_expand: true, y_align: Clutter.ActorAlign.CENTER,
        }));
        header.add_child(iconButton('window-close-symbolic', 'Close Clipboard', () => this.close()));
        this.root.add_child(header);

        this.body = new St.BoxLayout({vertical: true, style_class: 'clipboard-gnome-body'});
        this.root.add_child(this.body);
        this._showList('');
        this.setInitialKeyFocus(this.search.clutter_text);
    }

    _showList(query) {
        this.editing = false;
        clear(this.body);
        this.rows = [];
        this.index = -1;

        const tabs = new St.BoxLayout({style_class: 'clipboard-gnome-tabs'});
        this.historyTab = button('History', () => this._setTab('history'));
        this.snippetsTab = button('Snippets', () => this._setTab('snippets'));
        tabs.add_child(this.historyTab);
        tabs.add_child(this.snippetsTab);
        this.body.add_child(tabs);

        this.search = new St.Entry({
            text: query, hint_text: 'Search clipboard', can_focus: true,
            style_class: 'clipboard-gnome-search',
            primary_icon: new St.Icon({icon_name: 'edit-find-symbolic', icon_size: 16}),
        });
        this.body.add_child(this.search);

        this.scroll = new St.ScrollView({
            overlay_scrollbars: true,
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            style_class: 'clipboard-gnome-scroll',
        });
        this.list = new St.BoxLayout({vertical: true, style_class: 'clipboard-gnome-list'});
        this.scroll.set_child(this.list);
        this.body.add_child(this.scroll);
        this.footer = new St.BoxLayout({style_class: 'clipboard-gnome-footer'});
        this.body.add_child(this.footer);
        this.search.clutter_text.connect('text-changed', () => this.refresh());
        this.refresh();
    }

    _setTab(tab) {
        this.tab = tab;
        this.index = -1;
        this.search.set_text('');
        this.refresh();
        this.search.clutter_text.grab_key_focus();
    }

    refresh() {
        if (this.editing)
            return;

        const active = this.rows[this.index]?.entry.id;
        this.rows = [];
        this.index = -1;
        clear(this.list);
        clear(this.footer);
        this.historyTab.remove_style_pseudo_class('selected');
        this.snippetsTab.remove_style_pseudo_class('selected');
        const activeTab = this.tab === 'history' ? this.historyTab : this.snippetsTab;
        activeTab.add_style_pseudo_class('selected');

        const query = this.search.get_text();
        if (this.tab === 'history') {
            const normalized = query.trim().toLowerCase();
            const entries = this.store.history.filter(entry => this._matches(entry, normalized));
            this._section('Pinned', entries.filter(entry => entry.pinned));
            this._section('Recent', entries.filter(entry => !entry.pinned));
            this.footer.add_child(new St.Label({
                text: `${this.store.history.length} / ${HISTORY_LIMIT} items`,
                x_expand: true, y_align: Clutter.ActorAlign.CENTER,
                style_class: 'clipboard-gnome-secondary',
            }));
            const clearButton = button('Clear recent', () => this._change(() => this.store.clearRecent(), this.search.clutter_text));
            clearButton.reactive = clearButton.can_focus = this.store.history.some(entry => !entry.pinned);
            this.footer.add_child(clearButton);
        } else {
            this._section(null, this.store.searchSnippets(query));
            this.footer.add_child(new St.Widget({x_expand: true}));
            this.footer.add_child(button('New snippet', () => this._editor(null)));
        }

        if (!this.rows.length) {
            const message = query.trim() ? 'No matching items' :
                this.tab === 'history' ? 'Copy something to start your history' : 'No saved snippets yet';
            this.list.add_child(label(message, 'clipboard-gnome-empty'));
            return;
        }

        const previous = this.rows.findIndex(row => row.entry.id === active);
        this._select(Math.max(previous, 0), false);
    }

    _matches(entry, query) {
        const text = entry.text ?? `Image ${entry.mime.split('/')[1]}`;
        return preview(text).toLowerCase().includes(query);
    }

    _section(title, entries) {
        if (title && entries.length)
            this.list.add_child(label(title, 'clipboard-gnome-section'));

        for (const entry of entries)
            this._row(entry);
    }

    _row(entry) {
        const snippet = this.tab === 'snippets';
        const row = new St.BoxLayout({style_class: 'clipboard-gnome-row'});
        const content = new St.BoxLayout({
            x_expand: true, x_align: Clutter.ActorAlign.FILL,
            style_class: 'clipboard-gnome-item-content',
        });
        const text = new St.BoxLayout({vertical: true, x_expand: true,
            y_align: Clutter.ActorAlign.CENTER});
        if (entry.text === undefined) {
            const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
            const thumbnail = St.TextureCache.get_default().load_file_async(
                this.store.imageFile(entry), 52, 42, scale, row.get_resource_scale());
            content.add_child(new St.Bin({
                child: thumbnail, width: 52, height: 42,
                x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER,
                style_class: 'clipboard-gnome-thumbnail',
            }));
        }

        const title = snippet ? entry.name : entry.text === undefined
            ? `${entry.mime.split('/')[1].toUpperCase()} image`
            : preview(entry.text) || 'Whitespace';
        const mainLabel = label(title.slice(0, 180), 'clipboard-gnome-item-title');
        mainLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        text.add_child(mainLabel);
        if (snippet) {
            const subtitle = label(preview(entry.text).slice(0, 180), 'clipboard-gnome-secondary');
            subtitle.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            text.add_child(subtitle);
        }
        content.add_child(text);

        const choose = new St.Button({
            child: content, x_expand: true, can_focus: true,
            accessible_name: `Paste ${title.slice(0, 100)}`,
            style_class: 'clipboard-gnome-item-button',
        });
        choose.connect('clicked', () => this.useEntry(entry, false));
        row.add_child(choose);
        row.add_child(iconButton('edit-copy-symbolic', 'Copy only', () => this.useEntry(entry, true)));
        if (snippet) {
            row.add_child(iconButton('document-edit-symbolic', 'Edit snippet',
                () => this._editor(entry)));
        } else {
            row.add_child(iconButton(entry.pinned ? 'starred-symbolic' : 'non-starred-symbolic',
                entry.pinned ? 'Unpin item' : 'Pin item',
                () => this._change(() => this.store.togglePin(entry.id), this.search.clutter_text)));
            if (entry.text !== undefined) {
                row.add_child(iconButton('list-add-symbolic', 'Save as snippet',
                    () => this._editor(null, entry.text)));
            }
        }
        row.add_child(iconButton('edit-delete-symbolic', snippet ? 'Delete snippet' : 'Delete item',
            () => this._change(() => snippet
                ? this.store.deleteSnippet(entry.id)
                : this.store.deleteHistory(entry.id), this.search.clutter_text)));
        this.list.add_child(row);
        this.rows.push({entry, row});
    }

    _select(index, scroll = true) {
        if (index < 0 || index >= this.rows.length)
            return;

        this.rows[this.index]?.row.remove_style_pseudo_class('selected');
        this.index = index;
        const {row} = this.rows[index];
        row.add_style_pseudo_class('selected');
        if (scroll) {
            const {y1, y2} = row.get_allocation_box();
            this.scroll.get_vadjustment().clamp_page(y1, y2);
        }
    }

    _change(action, focus) {
        try {
            action();
            this.refresh();
        } catch (error) {
            this.footer.add_child(label('Could not save changes', 'clipboard-gnome-error'));
            console.warn(`clipboard-gnome-ng could not save changes: ${error.message}`);
        }
        focus.grab_key_focus();
    }

    _editor(entry, initialText = '') {
        this.queryBeforeEditing = this.search.get_text();
        this.editing = true;
        clear(this.body);
        this.body.add_child(label(entry ? 'Edit snippet' : 'New snippet', 'clipboard-gnome-section'));
        const name = new St.Entry({text: entry?.name ?? '', hint_text: 'Name',
            accessible_name: 'Snippet name', can_focus: true});
        const value = new St.Entry({text: entry?.text ?? initialText, hint_text: 'Text to paste',
            accessible_name: 'Snippet text', can_focus: true,
            style_class: 'clipboard-gnome-editor-text'});
        value.clutter_text.single_line_mode = false;
        value.clutter_text.line_wrap = true;
        value.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
        const textScroll = new St.ScrollView({
            style_class: 'clipboard-gnome-editor-scroll', overlay_scrollbars: true,
            hscrollbar_policy: St.PolicyType.NEVER, vscrollbar_policy: St.PolicyType.AUTOMATIC,
        });
        const editorLayout = new St.BoxLayout({vertical: true});
        editorLayout.add_child(value);
        textScroll.set_child(editorLayout);
        this.body.add_child(name);
        this.body.add_child(textScroll);

        const errorLabel = label('', 'clipboard-gnome-error');
        this.body.add_child(errorLabel);
        const actions = new St.BoxLayout({style_class: 'clipboard-gnome-footer'});
        actions.add_child(new St.Widget({x_expand: true}));
        actions.add_child(button('Cancel', () => this._endEdit()));
        actions.add_child(button('Save snippet', () => {
            try {
                this.store.saveSnippet(entry?.id, name.get_text(), value.get_text());
                this.tab = 'snippets';
                this.queryBeforeEditing = '';
                this._endEdit();
            } catch (error) {
                errorLabel.set_text(error.message);
            }
        }));
        this.body.add_child(actions);
        name.clutter_text.grab_key_focus();
    }

    _endEdit() {
        this._showList(this.queryBeforeEditing);
        this.search.clutter_text.grab_key_focus();
    }

    vfunc_captured_event(event) {
        if (event.type() === Clutter.EventType.BUTTON_PRESS && event.get_button() === 1) {
            // The modal grab covers the screen. Hit-test the visible panel, including its padding.
            const panel = this.contentLayout.get_parent();
            const [valid, x, y] = panel.transform_stage_point(...event.get_coords());
            if (valid && (x < 0 || y < 0 || x >= panel.width || y >= panel.height)) {
                this.close();
                return Clutter.EVENT_STOP;
            }
        }
        if (event.type() !== Clutter.EventType.KEY_PRESS)
            return super.vfunc_captured_event(event);

        const key = event.get_key_symbol();
        const modifiers = event.get_state();
        const superPressed = modifiers & (Clutter.ModifierType.SUPER_MASK | Clutter.ModifierType.MOD4_MASK);
        if (superPressed && (key === Clutter.KEY_v || key === Clutter.KEY_V)) {
            this.close();
            return Clutter.EVENT_STOP;
        }
        if (key === Clutter.KEY_Escape) {
            if (this.editing)
                this._endEdit();
            else
                this.close();
            return Clutter.EVENT_STOP;
        }
        if (!this.editing && global.stage.key_focus === this.search.clutter_text) {
            if (key === Clutter.KEY_Down || key === Clutter.KEY_Up) {
                this._select(this.index + (key === Clutter.KEY_Down ? 1 : -1));
                return Clutter.EVENT_STOP;
            }
            if ((key === Clutter.KEY_Return || key === Clutter.KEY_KP_Enter) && this.rows[this.index]) {
                this.useEntry(this.rows[this.index].entry, !!(modifiers & Clutter.ModifierType.SHIFT_MASK));
                return Clutter.EVENT_STOP;
            }
        }
        return super.vfunc_captured_event(event);
    }
});
