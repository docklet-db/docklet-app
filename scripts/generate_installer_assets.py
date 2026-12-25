#!/usr/bin/env python3
"""Deterministically rasterizes Docklet's macOS & Windows installer vector assets.

Outputs:
- assets/installer/macos/dmg-background.png        (660x400 @1x)
- assets/installer/macos/dmg-background@2x.png     (1320x800 @2x)
- assets/installer/macos/dmg-background.tiff       (Multi-representation HiDPI TIFF)
- assets/installer/macos/volume-icon.icns          (macOS custom DMG volume icon)
- assets/installer/windows/hero-banner.bmp         (1240x360 24-bit HiDPI BMP)
- assets/installer/windows/wizard-side.bmp         (328x628 24-bit HiDPI BMP)
- assets/installer/windows/wizard-small.bmp        (110x110 24-bit HiDPI BMP)
- assets/installer/windows/setup-icon.ico          (Multi-size 16..256px app icon)
- assets/installer/windows/sql-file.ico            (Multi-size 16..256px .sql document icon)
"""

from pathlib import Path
import shutil
import subprocess
import tempfile
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
MAC_DIR = ROOT / "assets" / "installer" / "macos"
WIN_DIR = ROOT / "assets" / "installer" / "windows"
APP_ICON_SVG = ROOT / "assets" / "icon.svg"


def rsvg(svg_path: Path, png_path: Path, width: int, height: int) -> None:
    subprocess.run(
        [
            "rsvg-convert",
            "-w",
            str(width),
            "-h",
            str(height),
            str(svg_path),
            "-o",
            str(png_path),
        ],
        check=True,
    )


def save_rgb_bmp(png_path: Path, bmp_path: Path, bg=(255, 255, 255)) -> None:
    with Image.open(png_path) as im:
        rgba = im.convert("RGBA")
        canvas = Image.new("RGB", rgba.size, bg)
        canvas.paste(rgba, mask=rgba.split()[3])
        canvas.save(bmp_path, format="BMP")


def build_icns(svg_path: Path, icns_path: Path) -> None:
    with tempfile.TemporaryDirectory() as tmp:
        master = Path(tmp) / "master_1024.png"
        rsvg(svg_path, master, 1024, 1024)
        with Image.open(master) as im:
            im.convert("RGBA").save(icns_path, format="ICNS")


def build_ico(svg_path: Path, ico_path: Path) -> None:
    with tempfile.TemporaryDirectory() as tmp:
        master = Path(tmp) / "master.png"
        rsvg(svg_path, master, 256, 256)
        with Image.open(master) as im:
            rgba = im.convert("RGBA")
            rgba.save(
                ico_path,
                format="ICO",
                sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
            )


def main() -> None:
    MAC_DIR.mkdir(parents=True, exist_ok=True)
    WIN_DIR.mkdir(parents=True, exist_ok=True)

    # 1. macOS DMG Retina backgrounds (@1x + @2x + multi-representation HiDPI TIFF)
    bg_svg = MAC_DIR / "dmg-background.svg"
    bg_1x = MAC_DIR / "dmg-background.png"
    bg_2x = MAC_DIR / "dmg-background@2x.png"
    bg_tiff = MAC_DIR / "dmg-background.tiff"
    rsvg(bg_svg, bg_1x, 660, 400)
    rsvg(bg_svg, bg_2x, 1320, 800)

    # Stamp explicit 72 DPI on @1x and 144 DPI on @2x before tiffutil HiDPI merge
    for path, dpi in ((bg_1x, 72), (bg_2x, 144)):
        with Image.open(path) as im:
            im.save(path, format="PNG", dpi=(dpi, dpi))

    subprocess.run(
        [
            "/usr/bin/tiffutil",
            "-cathidpicheck",
            str(bg_1x),
            str(bg_2x),
            "-out",
            str(bg_tiff),
        ],
        check=True,
    )

    # 2. macOS custom DMG volume icon (.icns)
    build_icns(MAC_DIR / "volume-icon.svg", MAC_DIR / "volume-icon.icns")

    # 3. Windows HiDPI BMP banners & multi-size ICO icons
    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        hero_png = tmp_dir / "hero.png"
        side_png = tmp_dir / "side.png"
        small_png = tmp_dir / "small.png"

        rsvg(WIN_DIR / "hero-banner.svg", hero_png, 1240, 360)
        rsvg(WIN_DIR / "wizard-side.svg", side_png, 328, 628)
        rsvg(APP_ICON_SVG, small_png, 110, 110)

        save_rgb_bmp(hero_png, WIN_DIR / "hero-banner.bmp")
        save_rgb_bmp(side_png, WIN_DIR / "wizard-side.bmp")
        save_rgb_bmp(small_png, WIN_DIR / "wizard-small.bmp", bg=(255, 255, 255))

    build_ico(APP_ICON_SVG, WIN_DIR / "setup-icon.ico")
    build_ico(WIN_DIR / "sql-file.svg", WIN_DIR / "sql-file.ico")

    # Keep temporary single-res PNGs out of git if .tiff is canonical? Keep @1x/@2x PNGs too for preview & fallback.
    print("Generated installer assets:")
    for p in sorted([*MAC_DIR.iterdir(), *WIN_DIR.iterdir()]):
        print(f"  {p.relative_to(ROOT)} ({p.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
