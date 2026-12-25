#!/usr/bin/env python3
"""Builds Docklet's macOS Pretty DMG installer deterministically without AppleScript.

Features:
- Multi-representation Retina (@1x 72 DPI + @2x 144 DPI) light-minimalist background
- Custom sculpted macOS volume icon (.VolumeIcon.icns + HFS+ custom icon attribute)
- Pre-configured Finder .DS_Store (toolbar/sidebar/pathbar/statusbar hidden, exact
  660x400 content viewport, 112pt icons centered on drop pedestals, .app extension hidden)
- Safe on headless CI runners (GitHub Actions macos-latest): zero Finder GUI / TCC prompts

Usage:
  python3 scripts/build_macos_dmg.py \
    --app dist/macos-arm64/Docklet.app \
    --version 0.4.8 \
    --out packages/Docklet-0.4.8-macos-arm64.dmg
"""

import argparse
from pathlib import Path
import sys

import dmgbuild


ROOT = Path(__file__).resolve().parent.parent
MAC_ASSETS = ROOT / "assets" / "installer" / "macos"


def build_pretty_dmg(app_path: Path, version: str, out_dmg: Path) -> None:
    app_path = app_path.resolve()
    if not app_path.is_dir() or app_path.suffix != ".app":
        raise SystemExit(f"error: valid .app bundle not found at {app_path}")

    bg_tiff = MAC_ASSETS / "dmg-background.tiff"
    vol_icns = MAC_ASSETS / "volume-icon.icns"
    if not bg_tiff.is_file():
        raise SystemExit(f"error: missing DMG background {bg_tiff}")
    if not vol_icns.is_file():
        raise SystemExit(f"error: missing DMG volume icon {vol_icns}")

    out_dmg = out_dmg.resolve()
    out_dmg.parent.mkdir(parents=True, exist_ok=True)
    if out_dmg.exists():
        out_dmg.unlink()

    app_name = app_path.name  # "Docklet.app"
    vol_name = f"Docklet {version}" if version else "Docklet"

    # Outer Finder WindowBounds includes the ~28pt macOS window titlebar,
    # giving an exact 660x400 inner canvas matching dmg-background(@2x).
    settings = {
        "format": "UDZO",
        "filesystem": "HFS+",
        "shrink": True,
        "files": [(str(app_path), app_name)],
        "symlinks": {"Applications": "/Applications"},
        "hide_extensions": [app_name],
        "icon": str(vol_icns),
        "background": str(bg_tiff),
        "show_status_bar": False,
        "show_tab_view": False,
        "show_toolbar": False,
        "show_pathbar": False,
        "show_sidebar": False,
        "window_rect": ((220, 160), (660, 428)),
        "default_view": "icon-view",
        "show_icon_preview": False,
        "include_icon_view_settings": True,
        "include_list_view_settings": False,
        "arrange_by": None,
        "grid_offset": (0, 0),
        "grid_spacing": 100,
        "scroll_position": (0, 0),
        "label_pos": "bottom",
        "text_size": 13,
        "icon_size": 112,
        "icon_locations": {
            app_name: (180, 182),
            "Applications": (480, 182),
        },
    }

    def on_progress(event: dict) -> None:
        if event.get("type") == "error::fatal":
            print(f"dmgbuild fatal: {event.get('message')}", file=sys.stderr)

    dmgbuild.build_dmg(
        filename=str(out_dmg),
        volume_name=vol_name,
        settings=settings,
        lookForHiDPI=False,  # bg_tiff is already a combined @1x+@2x HiDPI TIFF
        detach_retries=15,
        callback=on_progress,
    )
    print(f"Built Pretty DMG: {out_dmg} ({out_dmg.stat().st_size:,} bytes)")


def main() -> None:
    parser = argparse.ArgumentParser(description="Build Docklet macOS Pretty DMG")
    parser.add_argument("--app", required=True, help="Path to Docklet.app")
    parser.add_argument("--version", default="", help="Release version (e.g. 0.4.8)")
    parser.add_argument("--out", required=True, help="Output .dmg path")
    args = parser.parse_args()
    build_pretty_dmg(Path(args.app), args.version.lstrip("v"), Path(args.out))


if __name__ == "__main__":
    main()
