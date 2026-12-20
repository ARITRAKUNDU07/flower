#!/usr/bin/env python3
"""
WordBloom Photo Preparation Tool
Reads raw/<name>.(jpg|jpeg|png|webp), removes the background with rembg (-m u2net),
crops to the alpha bounding box + 4% margin, resizes the longest side to 2048 px,
saves WebP (quality 92, RGBA) into public/flowers/<name>.webp, and updates
public/flowers/manifest.json.

Install requirements:
  pip install "rembg[cpu,cli]" pillow numpy
"""

import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT / "raw"
OUT_DIR = ROOT / "public" / "flowers"
MANIFEST_PATH = OUT_DIR / "manifest.json"

FLOWERS = [
    ("rose",      {"orientation": "tensor", "relief": "rose",      "headRadius": 0.18}),
    ("sunflower", {"orientation": "mix",    "relief": "sunflower", "headRadius": 0.40}),
    ("lily",      {"orientation": "radial", "relief": "recurve",   "headRadius": 0.16}),
]


def find_raw_file(name: str):
    for ext in (".png", ".jpg", ".jpeg", ".webp"):
        p = RAW_DIR / f"{name}{ext}"
        if p.exists():
            return p
    return None


def remove_bg_with_rembg(src: Path, tmp_png: Path):
    if shutil.which("rembg") is None:
        raise RuntimeError('rembg CLI not found. Install with: pip install "rembg[cpu,cli]"')
    subprocess.run(["rembg", "i", "-m", "u2net", str(src), str(tmp_png)], check=True)


def crop_resize_analyze(img: Image.Image, target_long: int = 2048):
    rgba = img.convert("RGBA")
    arr = np.array(rgba)
    alpha = arr[:, :, 3]
    ys, xs = np.where(alpha > 20)
    if len(xs) == 0:
        raise ValueError("Image became completely transparent after background removal.")

    h, w = alpha.shape
    x0, x1 = int(xs.min()), int(xs.max())
    y0, y1 = int(ys.min()), int(ys.max())
    pad_x = int((x1 - x0 + 1) * 0.04)
    pad_y = int((y1 - y0 + 1) * 0.04)
    x0 = max(0, x0 - pad_x)
    y0 = max(0, y0 - pad_y)
    x1 = min(w - 1, x1 + pad_x)
    y1 = min(h - 1, y1 + pad_y)

    cropped = rgba.crop((x0, y0, x1 + 1, y1 + 1))
    cw, ch = cropped.size
    scale = target_long / max(cw, ch)
    nw, nh = max(1, round(cw * scale)), max(1, round(ch * scale))
    resized = cropped.resize((nw, nh), Image.Resampling.LANCZOS)

    # Estimate non-green centroid and dominant vivid colour for manifest.json
    rarr = np.array(resized)
    mask = rarr[:, :, 3] > 42
    r, g, b = rarr[:, :, 0].astype(np.float32), rarr[:, :, 1].astype(np.float32), rarr[:, :, 2].astype(np.float32)
    non_green = mask & ~((g > r * 1.12) & (g > b * 1.12) & (g > 38))
    ny, nx = np.where(non_green)
    if len(nx) > 0:
        cx = float(nx.mean() / nw)
        cy = float(ny.mean() / nh)
        rgb_ng = rarr[non_green][:, :3].astype(np.float32)
        sat = rgb_ng.max(axis=1) - rgb_ng.min(axis=1)
        vivid = rgb_ng[sat >= np.percentile(sat, 60)]
        dom = vivid.mean(axis=0) if len(vivid) else rgb_ng.mean(axis=0)
    else:
        cx, cy = 0.5, 0.5
        dom = np.array([255, 160, 190], dtype=np.float32)

    dom_hex = "#{:02x}{:02x}{:02x}".format(int(dom[0]), int(dom[1]), int(dom[2]))
    return resized, [round(cx, 3), round(cy, 3)], dom_hex


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    manifest = {}
    if MANIFEST_PATH.exists():
        try:
            manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
        except Exception:
            manifest = {}

    missing = []
    with tempfile.TemporaryDirectory() as td:
        for name, defaults in FLOWERS:
            raw_path = find_raw_file(name)
            out_path = OUT_DIR / f"{name}.webp"
            if raw_path is None:
                if not out_path.exists():
                    missing.append(f"public/flowers/{name}.webp")
                manifest.setdefault(name, {"center": [0.5, 0.5], **defaults})
                continue

            print(f"[prepare] Processing {raw_path.name} -> {out_path.name} ...")
            src_img = Image.open(raw_path)
            # If source already has real alpha transparency, skip rembg; otherwise run rembg -m u2net
            has_alpha = src_img.mode == "RGBA" and np.array(src_img)[:, :, 3].min() < 20
            if has_alpha:
                cutout = src_img
            else:
                tmp_png = Path(td) / f"{name}.png"
                remove_bg_with_rembg(raw_path, tmp_png)
                cutout = Image.open(tmp_png)

            final_img, center, dom_hex = crop_resize_analyze(cutout, 2048)
            final_img.save(out_path, "WEBP", quality=92, method=6)
            entry = manifest.get(name, {})
            manifest[name] = {
                **defaults,
                **entry,
                "center": entry.get("center", center),
                "dominantColor": dom_hex,
            }

    MANIFEST_PATH.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"[prepare] Updated {MANIFEST_PATH}")
    if missing:
        print("\nMissing flower cut-out photos (will use procedural fallback until added):")
        for m in missing:
            print(f"  - {m}")
    else:
        print("\nAll 8 flower photos are ready!")


if __name__ == "__main__":
    main()
