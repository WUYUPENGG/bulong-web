#!/usr/bin/env python3
"""从桌面端 aramhex 仓库同步只读公开数据到 shared/data/ 与 miniprogram/utils/。

仅导出纯只读统计数据、官方名称/合成路径与独立出装知识库，不包含任何凭据、用户数据或第三方版权贴图。

版本与下载信息从桌面端仓库的 git 标签推导（test.N → 1.3.0-test.N → BraumBro-Portable-<版本>.zip），
也可以用 --release-tag 显式指定。站点自己的字段（备案号）会从现有 catalog.json 里保留。
"""

from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

# 官网/小程序自己的字段，不来自桌面端：重新同步时从现有 catalog.json 里原样带过来
SITE_ONLY_META_KEYS = ("icp_beian", "psb_beian")


def rank_grade(rank: int | None, total: int | None) -> str:
    if not rank or not total:
        return "T3"
    ratio = rank / total
    if ratio <= 0.12:
        return "T0"
    if ratio <= 0.30:
        return "T1"
    if ratio <= 0.60:
        return "T2"
    if ratio <= 0.85:
        return "T3"
    return "T4"


def list_test_tags(source_root: Path) -> list[str]:
    """读桌面端仓库的标签（refs/tags 与 packed-refs），不调用 git 可执行文件。

    不走 `git tag`：这台 Mac 的 python3 是 x86_64（Rosetta），它拉起的 git 走 xcrun 时
    找不到 x86_64 的 libxcrun，会直接失败。直接读 .git 目录没有这个坑。
    """
    git_dir = source_root / ".git"
    if git_dir.is_file():  # worktree / 子模块：.git 是个指向真实目录的文件
        try:
            pointer = git_dir.read_text("utf-8").strip()
            if pointer.startswith("gitdir:"):
                git_dir = (source_root / pointer.split(":", 1)[1].strip()).resolve()
        except OSError:
            return []

    tags: set[str] = set()
    refs = git_dir / "refs" / "tags"
    if refs.is_dir():
        tags.update(p.name for p in refs.iterdir() if p.is_file())
    packed = git_dir / "packed-refs"
    if packed.is_file():
        try:
            for line in packed.read_text("utf-8", "replace").splitlines():
                if not line or line.startswith("#") or line.startswith("^"):
                    continue
                parts = line.split()
                if len(parts) == 2 and parts[1].startswith("refs/tags/"):
                    tags.add(parts[1][len("refs/tags/"):])
        except OSError:
            pass

    def tag_order(t: str) -> int:
        tail = t.rsplit(".", 1)[-1]
        return int(tail) if tail.isdigit() else 0

    return sorted((t for t in tags if t.startswith("test.")), key=tag_order)


def detect_release(source_root: Path, tag: str | None) -> dict:
    """推导当前测试包的版本号、产物名与下载入口。

    版本号规则见桌面端 lolhex/__init__.py（基础版本 + "-" + 测试标签），
    产物命名见桌面端 packaging/package.ps1（BraumBro-Portable-<版本>.zip）。
    """
    if not tag:
        tags = list_test_tags(source_root)
        tag = tags[-1] if tags else ""
    if not tag:
        raise SystemExit("没找到 test.* 标签，请用 --release-tag test.N 显式指定")

    base = "1.3.0"
    try:
        m = re.search(r'^__version__\s*=\s*"([^"]+)"', (source_root / "lolhex" / "__init__.py").read_text("utf-8"), re.M)
        if m:
            base = m.group(1)
    except OSError:
        pass

    version = f"{base}-{tag}"
    # Historical tags still refer to the original repository and package names.
    legacy = tag.startswith("test.") and tag[5:].isdigit() and int(tag[5:]) < 37
    repo = "WUYUPENGG/aramhex" if legacy else "WUYUPENGG/braum-bro"
    slug = "AramHex" if legacy else "BraumBro"
    asset = f"{slug}-Portable-{version}.zip"
    release_url = f"https://github.com/{repo}/releases/tag/{tag}"
    return {
        "release_version": version,
        "release_tag": tag,
        "release_url": release_url,
        # url 是官网同域直链（由 NAS 上的容器直接从 releases 卷发文件，不走 GitHub）；
        # github_url 是直链不可用时的备用地址。文件大小与 SHA-256 由页面运行时从 /api/releases 取。
        "download": {
            "file": asset,
            "url": f"/download/{asset}",
            "github_url": f"https://github.com/{repo}/releases/download/{tag}/{asset}",
        },
    }


def export_catalog(source_root: Path, dest_root: Path, release_tag: str | None = None) -> dict:
    data_dir = source_root / "lolhex" / "data"
    bundled = data_dir / "bundled"

    latest = json.loads((bundled / "latest.json").read_text("utf-8"))
    heroes_stats = json.loads((bundled / "heroes.json").read_text("utf-8"))
    core_builds = json.loads((bundled / "core_builds.json").read_text("utf-8"))
    hero_augments = json.loads((bundled / "hero_augments.json").read_text("utf-8"))
    item_meta = json.loads((bundled / "item_metadata.json").read_text("utf-8"))
    static = json.loads((data_dir / "static_bundled.json").read_text("utf-8"))
    knowledge = json.loads((data_dir / "item_knowledge.json").read_text("utf-8"))

    static_heroes = static.get("heroes") or {}
    static_items = static.get("items") or {}
    static_augs = static.get("augments") or {}

    def item_name(iid: str) -> str:
        s = str(iid)
        return (static_items.get(s) or {}).get("name") or (item_meta.get(s) or {}).get("name") or s

    def item_price(iid: str) -> int:
        s = str(iid)
        p = (static_items.get(s) or {}).get("price")
        if p is None:
            p = (item_meta.get(s) or {}).get("price")
        try:
            return int(p or 0)
        except (TypeError, ValueError):
            return 0

    # 1) 全英雄胜率榜 + 核心三件 + 精选高 Δ 海克斯
    hero_rows = []
    # Keep the interactive demo independent of the four-row mini-program payload.
    showcase = {}
    demo_ids = {
        "prismatic": ("3048", "1134", "1389"),
        "gold": ("3131", "3081", "2083"),
        "silver": ("1206", "1026", "1007", "3051", "1214"),
    }
    valid_wins = sorted(
        ((hid, float(row.get("win_rate") or 0.0)) for hid, row in heroes_stats.items() if row.get("win_rate") is not None),
        key=lambda kv: -kv[1],
    )
    rank_pos = {hid: idx + 1 for idx, (hid, _) in enumerate(valid_wins)}
    total_heroes = len(rank_pos)

    for hid, sh in static_heroes.items():
        st = heroes_stats.get(str(hid)) or {}
        rk = rank_pos.get(str(hid))
        win = st.get("win_rate")
        pick = st.get("pick_rate")
        games = int(st.get("games") or 0)
        cb_list = core_builds.get(str(hid)) or []
        top_build = cb_list[0] if cb_list else None
        core_items = [
            {"id": str(iid), "name": item_name(iid), "price": item_price(iid)}
            for iid in ((top_build or {}).get("items") or ())[:3]
        ]
        # 挑该英雄胜率最高的 4 个非低样本海克斯
        ha_map = hero_augments.get(str(hid)) or {}
        aug_cands = []
        base_win = float(win or 0.5)
        for aid, arow in ha_map.items():
            if not isinstance(arow, dict) or arow.get("low_sample"):
                continue
            aw = arow.get("win_rate")
            ag = int(arow.get("games") or 0)
            if aw is None or ag < 300:
                continue
            ainfo = static_augs.get(str(aid)) or {}
            if not ainfo.get("name"):
                continue
            delta = round((float(aw) - base_win) * 100.0, 1)
            aug_cands.append({
                "id": str(aid),
                "name": ainfo["name"],
                "rarity": ainfo.get("rarity") or "silver",
                "win": round(float(aw), 4),
                "delta": delta,
                "games": ag,
            })
        aug_cands.sort(key=lambda x: (-x["delta"], -x["games"]))
        if str(hid) in ("51", "119", "81"):
            tiers = {}
            for tier, ids in demo_ids.items():
                eligible = {a["id"]: a for a in aug_cands if a["rarity"] == tier}
                cards = [eligible[aid] for aid in ids if aid in eligible][:3]
                if len(cards) == 3:
                    cards.sort(key=lambda a: a["win"], reverse=True)
                    tiers[tier] = [{k: cards[i][k] for k in ("id", "games", "win")} for i in (2, 0, 1)]
            if len(tiers) == len(demo_ids):
                showcase[str(hid)] = tiers
        hero_rows.append({
            "id": str(hid),
            "name": sh.get("name") or str(hid),
            "nick": sh.get("nick") or "",
            "roles": list(sh.get("roles") or ()),
            "keywords": str(sh.get("keywords") or "").lower(),
            "win": round(float(win), 4) if win is not None else None,
            "pick": round(float(pick), 4) if pick is not None else None,
            "games": games,
            "rank": rk,
            "grade": rank_grade(rk, total_heroes),
            "core_items": core_items,
            "core_win": round(float(top_build["win"]), 4) if top_build and top_build.get("win") is not None else None,
            "top_augments": aug_cands[:4],
        })
    hero_rows.sort(key=lambda x: (x["rank"] if x["rank"] is not None else 9999, x["name"]))

    # 2) 装备目录（含合成路径）+ 知识库针对场景 / 高性价比池 / 避坑陷阱
    item_rows = []
    for iid, meta in item_meta.items():
        if not isinstance(meta, dict):
            continue
        cat = meta.get("category") or "other"
        price = item_price(iid)
        if cat not in ("complete_equipment", "boots") and str(iid) not in ("3123", "3916", "3076", "3177", "3112", "2051"):
            continue
        if price > 4500:
            continue
        si = static_items.get(str(iid)) or {}
        from_ids = [str(x) for x in (si.get("from") or meta.get("from") or ())]
        item_rows.append({
            "id": str(iid),
            "name": item_name(iid),
            "price": price,
            "category": cat,
            "types": list(meta.get("types") or ()),
            "from": [{"id": fid, "name": item_name(fid), "price": item_price(fid)} for fid in from_ids],
        })
    item_rows.sort(key=lambda x: (0 if x["category"] == "complete_equipment" else 1, -x["price"], x["name"]))

    # 3) 全量海克斯词典
    rarity_order = {"prismatic": 0, "gold": 1, "silver": 2}
    aug_rows = []
    for aid, info in static_augs.items():
        if not isinstance(info, dict) or not info.get("name"):
            continue
        aug_rows.append({
            "id": str(aid),
            "name": info["name"],
            "rarity": info.get("rarity") or "silver",
            "desc": (info.get("desc") or "").strip(),
        })
    aug_rows.sort(key=lambda x: (rarity_order.get(x["rarity"], 9), x["name"]))

    release = detect_release(source_root, release_tag)

    # 站点自己的字段（备案号等）不在桌面端仓库里，重新同步时从现有 catalog.json 原样带过来
    existing_meta: dict = {}
    existing_file = dest_root / "shared" / "data" / "catalog.json"
    if existing_file.exists():
        try:
            existing_meta = json.loads(existing_file.read_text("utf-8")).get("meta") or {}
        except (OSError, ValueError):
            existing_meta = {}

    meta = {
            "app_name": "好哥们布隆",
            "tagline": "画面识别为主的海克斯大乱斗桌面助手：选人补位、海克斯三选一、商店出装、双方阵容分析全程辅助",
            **release,
            "releases_url": "https://github.com/WUYUPENGG/braum-bro/releases",
            "repo_url": "https://github.com/WUYUPENGG/braum-bro",
            "issues_url": "https://github.com/WUYUPENGG/braum-bro/issues",
            "patch": str(latest.get("patch") or knowledge.get("patch") or "16.23"),
            "dataset_seq": int(latest.get("seq") or knowledge.get("dataset_seq") or 22),
            "snapshot_at": str(latest.get("snapshot_at") or knowledge.get("dataset_snapshot") or ""),
            "total_matches": int(latest.get("matches") or 8401866),
            "static_generated": str(static.get("generated") or knowledge.get("static_generated") or ""),
            "hero_count": len(hero_rows),
            "augment_count": len(aug_rows),
            "item_count": len(item_rows),
            "data_attribution": "海克斯大乱斗统计数据（github.com/czgreat/aramhex-data），CC BY-NC 4.0",
            "art_copyright_notice": "统计数据的 CC BY-NC 4.0 许可不覆盖英雄头像、装备图标等游戏美术资源，其版权属于 Riot Games / 腾讯；本站点与小程序仅展示非商用统计数据与规则知识。",
            # 备案号：官网页脚显示并链接到工信部 / 公安部查询页，留空则不显示。
            # 陕ICP备2026037534号：2026-12-10 审核通过（主体：吴玉鹏）。公安联网备案办下来后填 psb_beian。
            "icp_beian": "陕ICP备2026037534号",
            "psb_beian": "",
    }
    for key in SITE_ONLY_META_KEYS:
        if existing_meta.get(key):
            meta[key] = existing_meta[key]

    catalog = {
        "schema_version": 1,
        "meta": meta,
        # 与桌面端 test.34 的实际行为对齐（依据：lolhex/lcu_readonly.py、lolhex/live_client.py、
        # lolhex/vision/window.py、PRIVACY.md）。改之前这里写的是「不连接 LCU、不访问 2999」，已不成立。
        "compliance": [
            "不向游戏客户端写入任何数据（没有任何 LCU 写操作）",
            "不读取游戏进程内存",
            "不向游戏进程注入代码或 DLL",
            "不模拟任何键盘或鼠标输入",
            "本机 LCU 只读查战绩（仅 4 个 GET 接口）：默认开启，可在设置里一键关闭",
            "本机 2999 局内面板只读查询（仅 2 个公开接口）：默认开启，可在设置里一键关闭",
            "默认带随机匿名编号访问官网，可在设置里关闭；排查问题时可上传脱敏日志",
            "无广告、无需注册登录；统计数据 CC BY-NC 4.0，仅限非商用",
        ],
        "heroes": hero_rows,
        "items": item_rows,
        "augments": aug_rows,
        "knowledge": {
            "disclaimer": "规则推荐 · 非统计结论",
            "high_value_pool": knowledge.get("high_value_pool") or {},
            "counter_scenarios": knowledge.get("counter_scenarios") or {},
            "trap_items": knowledge.get("trap_items") or [],
            "augment_synergies": knowledge.get("augment_synergies") or {},
        },
    }

    demo_file = dest_root / "site" / "src" / "data" / "showcase.json"
    demo_file.parent.mkdir(parents=True, exist_ok=True)
    demo_file.write_text(json.dumps(showcase, indent=2, sort_keys=True) + "\n", encoding="utf-8")

    shared_dir = dest_root / "shared" / "data"
    shared_dir.mkdir(parents=True, exist_ok=True)
    raw_json = json.dumps(catalog, ensure_ascii=False, separators=(",", ":"))
    (shared_dir / "catalog.json").write_text(raw_json, encoding="utf-8")
    (shared_dir / "catalog.js").write_text(f"window.ARAMHEX_CATALOG = {raw_json};\n", encoding="utf-8")

    # 微信小程序端使用 CommonJS module.exports（精简版，单包体积 < 400KB，满足小程序首包限制）
    mp_utils = dest_root / "miniprogram" / "utils"
    mp_utils.mkdir(parents=True, exist_ok=True)
    (mp_utils / "catalog.js").write_text(f"module.exports = {raw_json};\n", encoding="utf-8")
    return catalog


def main() -> None:
    parser = argparse.ArgumentParser(description="从 aramhex 导出官网与小程序共享只读数据")
    parser.add_argument("--source", default="../aramhex", help="aramhex 仓库路径")
    parser.add_argument("--release-tag", default=None, help="发布标签（默认取桌面端仓库最新的 test.* 标签）")
    args = parser.parse_args()
    dest_root = Path(__file__).resolve().parent.parent
    src_root = (dest_root / args.source).resolve()
    cat = export_catalog(src_root, dest_root, args.release_tag)
    m = cat["meta"]
    print(
        f"导出完成：{m['release_version']} · patch {m['patch']} (seq {m['dataset_seq']}) · "
        f"{m['hero_count']} 英雄 · {m['item_count']} 装备 · {m['augment_count']} 海克斯 · "
        f"{m['total_matches']:,} 场统计"
    )


if __name__ == "__main__":
    main()
