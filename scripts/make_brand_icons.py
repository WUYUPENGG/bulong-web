#!/usr/bin/env python3
"""从一张方形原图生成官网用的整套图标。

    python3 scripts/make_brand_icons.py ~/Downloads/Gemini_Generated_Image_rzakjrzakjrzakjr.jpeg

输出（全部由同一张原图缩小，不做裁切、不加圆角，和桌面端图标保持一致）：

    site/public/favicon.ico               16 / 32 / 48 多尺寸，浏览器标签页
    site/public/assets/brand-icon.png     256，导航栏与下载卡片
    site/public/assets/apple-touch-icon.png  180，iOS 添加到主屏幕
    site/public/assets/icon-192.png       192，site.webmanifest
    site/public/assets/icon-512.png       512，site.webmanifest
    preview/assets/brand-icon.png         256，本地预览页
    miniprogram/brand-icon.png            256，小程序

依赖 Pillow（仓库里的其他脚本也用）。
"""

from __future__ import annotations

import argparse
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent

# (相对路径, 边长)；favicon.ico 单独处理
PNG_TARGETS = [
    ("site/public/assets/brand-icon.png", 256),
    ("site/public/assets/apple-touch-icon.png", 180),
    ("site/public/assets/icon-192.png", 192),
    ("site/public/assets/icon-512.png", 512),
    ("preview/assets/brand-icon.png", 256),
    ("miniprogram/brand-icon.png", 256),
]
ICO_TARGET = "site/public/favicon.ico"
ICO_SIZES = [16, 32, 48]


def main() -> None:
    parser = argparse.ArgumentParser(description="生成官网图标整套尺寸")
    parser.add_argument("source", help="方形原图路径（PNG / JPEG）")
    parser.add_argument("--root", default=str(ROOT), help="仓库根目录，默认脚本所在仓库")
    args = parser.parse_args()

    root = Path(args.root).resolve()
    src = Image.open(args.source).convert("RGB")
    w, h = src.size
    if w != h:
        raise SystemExit(f"原图必须是正方形，现在是 {w}x{h}")

    for rel, size in PNG_TARGETS:
        out = root / rel
        out.parent.mkdir(parents=True, exist_ok=True)
        img = src.resize((size, size), Image.LANCZOS)
        # optimize=True：同样的像素，文件更小
        img.save(out, format="PNG", optimize=True)
        print(f"{rel:44s} {size:>4d}px  {out.stat().st_size / 1024:7.1f} KB")

    ico = root / ICO_TARGET
    ico.parent.mkdir(parents=True, exist_ok=True)
    src.resize((256, 256), Image.LANCZOS).save(ico, format="ICO", sizes=[(n, n) for n in ICO_SIZES])
    print(f"{ICO_TARGET:44s} {str(ICO_SIZES):>7s}  {ico.stat().st_size / 1024:7.1f} KB")


if __name__ == "__main__":
    main()
