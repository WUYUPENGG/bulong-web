#!/usr/bin/env python3
"""一键构建并打包好哥们布隆官网（Astro 静态包）与微信小程序源码包，输出 SHA256SUMS.txt 与清单。

用法：
  python3 scripts/package_release.py --version v0.1.0
"""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import subprocess
import sys
import zipfile
from datetime import datetime, timezone
from pathlib import Path

EXCLUDE_NAMES = {".DS_Store", "Thumbs.db", "__pycache__"}


def run(cmd: list[str], cwd: Path) -> None:
    print(f"+ ({cwd.name}) {' '.join(cmd)}")
    subprocess.run(cmd, cwd=str(cwd), check=True)


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def zip_dir(src_dir: Path, dst_zip: Path, *, root_prefix: str = "") -> int:
    count = 0
    with zipfile.ZipFile(dst_zip, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for fp in sorted(src_dir.rglob("*")):
            if fp.is_dir():
                continue
            if any(part in EXCLUDE_NAMES for part in fp.parts):
                continue
            rel = fp.relative_to(src_dir)
            arcname = f"{root_prefix}/{rel.as_posix()}" if root_prefix else rel.as_posix()
            zf.write(fp, arcname)
            count += 1
    return count


def git_head(repo_root: Path) -> str:
    try:
        out = subprocess.check_output(["git", "rev-parse", "--short", "HEAD"], cwd=str(repo_root), text=True)
        return out.strip()
    except Exception:
        return "unknown"


def main() -> None:
    parser = argparse.ArgumentParser(description="打包 aramhex-web 官网静态包与小程序源码包")
    parser.add_argument("--version", default="v0.1.0", help="发布版本号（如 v0.1.0）")
    parser.add_argument("--skip-build", action="store_true", help="跳过 astro build，直接复用现有 site/dist")
    args = parser.parse_args()

    repo_root = Path(__file__).resolve().parent.parent
    site_dir = repo_root / "site"
    dist_dir = site_dir / "dist"
    mp_dir = repo_root / "miniprogram"
    out_dir = repo_root / "releases" / args.version

    # 1) 校验微信小程序全部页面与只读数据
    run(["node", str(repo_root / "scripts" / "verify_miniprogram.mjs")], cwd=repo_root)

    # 2) 构建 Astro 静态官网并同步 preview/site.html
    if not args.skip_build:
        if not (site_dir / "node_modules").is_dir():
            run(["npm", "ci"], cwd=site_dir)
        run(["npm", "run", "build"], cwd=site_dir)
    if not (dist_dir / "index.html").is_file():
        sys.exit(f"缺少构建产物：{dist_dir / 'index.html'}")

    dist_html = (dist_dir / "index.html").read_text(encoding="utf-8")
    # 独立部署的静态官网包：修正指向小程序预览的相对路径或保留外部说明，并同步 preview/site.html
    preview_html = dist_html.replace("../preview/miniprogram.html", "./miniprogram.html").replace(
        "../preview/index.html", "./index.html"
    )
    (repo_root / "preview" / "site.html").write_text(preview_html, encoding="utf-8")

    # 3) 生成干净发布目录
    if out_dir.exists():
        shutil.rmtree(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    # 官网独立部署包里顺带放入一份只读 H5 版 miniprogram.html（复用 shared/data/catalog.js），
    # 让点击「小程序版 / 手机查数据」在任意静态服务器上也能直接打开无 404！
    stage_site = out_dir / "_stage_site"
    shutil.copytree(dist_dir, stage_site)
    # 复制只读手机查数据页进静态包根目录下的 miniprogram/index.html，并把官网内链指向 ./miniprogram/
    mp_web_dir = stage_site / "miniprogram"
    mp_web_dir.mkdir(parents=True, exist_ok=True)
    mp_preview_html = (repo_root / "preview" / "miniprogram.html").read_text(encoding="utf-8")
    mp_preview_html = (
        mp_preview_html.replace("../site/public/assets/brand-icon.png", "../assets/brand-icon.png")
        .replace("../shared/data/catalog.js", "../data/catalog.js")
        .replace('href="./site.html"', 'href="../index.html"')
    )
    (mp_web_dir / "index.html").write_text(mp_preview_html, encoding="utf-8")
    data_out = stage_site / "data"
    data_out.mkdir(parents=True, exist_ok=True)
    shutil.copy2(repo_root / "shared" / "data" / "catalog.js", data_out / "catalog.js")
    shutil.copy2(repo_root / "shared" / "data" / "catalog.json", data_out / "catalog.json")

    deployed_index = dist_html.replace("../preview/miniprogram.html", "./miniprogram/").replace(
        "../preview/index.html", "./"
    )
    (stage_site / "index.html").write_text(deployed_index, encoding="utf-8")

    site_zip = out_dir / f"aramhex-web-site-{args.version}.zip"
    mp_zip = out_dir / f"aramhex-web-miniprogram-{args.version}.zip"

    site_files = zip_dir(stage_site, site_zip)
    mp_files = zip_dir(mp_dir, mp_zip, root_prefix=f"aramhex-miniprogram-{args.version}")
    shutil.rmtree(stage_site)

    # 4) 生成 SHA256SUMS.txt 与 RELEASE_MANIFEST.json
    catalog = json.loads((repo_root / "shared" / "data" / "catalog.json").read_text(encoding="utf-8"))
    meta = catalog.get("meta") or {}
    artifacts = []
    sha_lines = []
    for zpath, fcount, kind in (
        (site_zip, site_files, "astro_static_site"),
        (mp_zip, mp_files, "wechat_miniprogram"),
    ):
        digest = sha256_file(zpath)
        sha_lines.append(f"{digest}  {zpath.name}")
        artifacts.append({
            "name": zpath.name,
            "kind": kind,
            "files": fcount,
            "size_bytes": zpath.stat().st_size,
            "sha256": digest,
        })

    (out_dir / "SHA256SUMS.txt").write_text("\n".join(sha_lines) + "\n", encoding="utf-8")
    manifest = {
        "version": args.version,
        "git_commit": git_head(repo_root),
        "built_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "data_patch": meta.get("patch"),
        "dataset_seq": meta.get("dataset_seq"),
        "static_generated": meta.get("static_generated"),
        "desktop_release_version": meta.get("release_version"),
        "data_attribution": meta.get("data_attribution"),
        "artifacts": artifacts,
    }
    (out_dir / "RELEASE_MANIFEST.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )

    print("\n打包完成：")
    for a in artifacts:
        print(f"  - {a['name']} ({a['size_bytes'] / 1024:.1f} KB, {a['files']} files) sha256={a['sha256'][:16]}...")
    print(f"输出目录：{out_dir}")


if __name__ == "__main__":
    main()
