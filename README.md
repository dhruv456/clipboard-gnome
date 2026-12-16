# clipboard-gnome-ng

A clipboard history and snippet picker for Ubuntu 26.04 with GNOME Shell 50 on Wayland.

```sh
./install.sh
```

Run the installer as your desktop user while signed in to GNOME. Sign out and back in, then press **Super+V**. The installer moves GNOME's notification shortcut off **Super+V**. **Super+M** can still open notifications on a default Ubuntu setup.

## Using the picker

- **History** keeps up to 10 distinct items, including pins. Use the star button to keep a text or image entry when older entries are dropped. If all 10 slots are pinned, unpin or delete an item to make room. **Clear recent** removes unpinned entries.
- **Snippets** keeps named reusable text, such as phone numbers, email addresses, or message templates, outside the history limit. Enter a snippet with **New snippet**, or use the plus button on a text entry in History. All tabs are searchable.
- **Emoji** lets you search GNOME’s offline catalog by English name, such as `rocket` or `thumbs up`. Use **Ctrl+Tab** to cycle tabs, the arrow keys to select an emoji, and **Page Up/Down** to browse pages. Click or press **Enter** to paste, or use **Shift+Enter** to copy only.
- Use **↑/↓** in the search field to select an item and **Enter** to paste. You can also click an item. Use the copy icon or **Shift+Enter** to copy without pasting. Click outside the picker, or press **Esc** or **Super+V**, to close it.
- For automatic paste, keep the original app focused. If the picker cannot safely send the shortcut, the item remains on the clipboard. Paste it using the destination app's shortcut. Known terminals receive **Ctrl+Shift+V** and other apps receive **Ctrl+V**.
- Copy plain text up to 256 KiB or PNG, JPEG, and WebP images up to 16 MiB. The destination app must support pasting the format. Clipboard capture starts when the extension loads.

History, images, and snippets are stored locally in `${XDG_DATA_HOME:-$HOME/.local/share}/clipboard-gnome` with user-only permissions. Files are unencrypted. Clipboard changes are ignored while the session is locked and when the source marks the clipboard with a recognized password-manager hint.

## Troubleshooting

### Super+V types a lowercase v or does nothing

Open a terminal in your GNOME desktop session and check both the master switch and clipboard-gnome-ng itself.

```sh
gsettings get org.gnome.shell disable-user-extensions
gnome-extensions info clipboard-gnome-ng
```

The first command reports whether user extensions are **disabled**. A result of `true` means the master switch is off. To turn it on, run the following command. This also allows other enabled user extensions to run.

```sh
gsettings set org.gnome.shell disable-user-extensions false
```

If clipboard-gnome-ng is installed but inactive, enable it and check its status again.

```sh
gnome-extensions enable clipboard-gnome-ng
gnome-extensions info clipboard-gnome-ng
```

Look for `Enabled: Yes` and `State: ACTIVE`. Copy a short piece of text and press **Super+V** (Windows key + V). If GNOME cannot find the extension after a fresh install, sign out and back in, then repeat the status check.

You can also open the **Extensions** app and turn on both the master switch and **clipboard-gnome-ng**. To see which other extensions are installed and whether each is active, run `gnome-extensions list --details`.

## Uninstall

```sh
./install.sh --uninstall
```

This restores the original **Super+V** notification binding if the installer displaced it. Uninstall leaves saved history and snippets in the local data directory for a future install.

## Development checks

```sh
gjs -m tests/store.test.js
glib-compile-schemas --strict --dry-run schemas
bash -n install.sh
```
