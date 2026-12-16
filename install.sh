#!/usr/bin/env bash
set -euo pipefail

if (( EUID == 0 )); then
    echo 'Run this as your desktop user, without sudo.' >&2
    exit 1
fi

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
uuid=clipboard-gnome-ng
case "${1:-}" in
    --uninstall)
        gjs -m "$root/manage-shortcut.js" disable
        installed="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$uuid"
        if [[ -d "$installed" ]]; then
            if ! gnome-extensions uninstall "$uuid" 2>/dev/null; then
                if [[ -f "$installed/metadata.json" ]]; then
                    rm -rf -- "$installed"
                else
                    echo "Cannot identify the extension directory: $installed" >&2
                    exit 1
                fi
            fi
        fi
        echo 'clipboard-gnome-ng removed. Saved items are still on this computer.'
        ;;
    '')
        case "$(gnome-shell --version)" in
            'GNOME Shell 50'|'GNOME Shell 50.'*) ;;
            *) echo 'clipboard-gnome-ng requires GNOME Shell 50.' >&2; exit 1 ;;
        esac
        package=$(mktemp -d)
        trap 'rm -rf -- "$package"' EXIT
        gnome-extensions pack --out-dir="$package" --extra-source=emoji.js --extra-source=picker.js \
            --extra-source=selection.js --extra-source=storage.js "$root"
        gnome-extensions install --force "$package/$uuid.shell-extension.zip"
        gjs -m "$root/manage-shortcut.js" enable
        legacy=clipboard-gnome@dhruv456
        if [[ -d "${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$legacy" ]]; then
            gnome-extensions uninstall "$legacy"
        fi
        echo 'clipboard-gnome-ng installed. Sign out and back in to load it, then press Super+V.'
        ;;
    *)
        echo "Usage: $0 [--uninstall]" >&2
        exit 2
        ;;
esac
