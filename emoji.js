import Gio from 'gi://Gio';

const resourcePath = '/org/gnome/shell/osk-layouts/emoji.json';
let catalog;

export function searchEmoji(query) {
    if (!catalog) {
        const resource = Gio.Resource.load('/usr/share/gnome-shell/gnome-shell-osk-layouts.gresource');
        const bytes = resource.lookup_data(resourcePath, Gio.ResourceLookupFlags.NONE);
        const data = JSON.parse(new TextDecoder().decode(bytes.get_data()));
        catalog = data.map(({char, name}) => ({
            id: char,
            text: char === '❤' ? '❤️' : char,
            name,
            keywords: name.toLowerCase(),
        }));
    }

    const normalized = query.trim().toLowerCase();
    if (!normalized)
        return catalog;

    const words = normalized.split(/\s+/);
    const matches = catalog.filter(entry =>
        entry.text === normalized || words.every(word => entry.keywords.includes(word)));
    const exact = matches.findIndex(entry => entry.keywords === normalized);
    if (exact > 0)
        matches.unshift(...matches.splice(exact, 1));
    return matches;
}
