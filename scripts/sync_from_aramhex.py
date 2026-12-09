#!/usr/bin/env python3
"""从桌面端 aramhex 仓库同步只读公开数据到 shared/data/ 与 miniprogram/utils/。

仅导出纯只读统计数据、官方名称/合成路径与独立出装知识库，不包含任何凭据、用户数据或第三方版权贴图。
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path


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


def export_catalog(source_root: Path, dest_root: Path) -> dict:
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

    catalog = {
        "schema_version": 1,
        "meta": {
            "app_name": "海斗帮手",
            "tagline": "纯截屏识别的海克斯大乱斗桌面助手，选人、三选一、商店阶段出装全程辅助",
            "release_version": "1.3.0-test.14",
            "release_tag": "test.14",
            "release_url": "https://github.com/WUYUPENGG/aramhex/releases/tag/test.14",
            "releases_url": "https://github.com/WUYUPENGG/aramhex/releases",
            "repo_url": "https://github.com/WUYUPENGG/aramhex",
            "issues_url": "https://github.com/WUYUPENGG/aramhex/issues",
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
        },
        "compliance": [
            "不连接 LCU 客户端接口",
            "不访问本地 2999 实时数据端口",
            "不读取游戏进程内存",
            "不注入游戏进程或 DLL",
            "不模拟任何键盘或鼠标输入",
            "不默认上传玩家或队友 ID",
            "无广告、无付费墙、纯非商用",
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
    args = parser.parse_args()
    dest_root = Path(__file__).resolve().parent.parent
    src_root = (dest_root / args.source).resolve()
    cat = export_catalog(src_root, dest_root)
    m = cat["meta"]
    print(
        f"导出完成：patch {m['patch']} (seq {m['dataset_seq']}) · "
        f"{m['hero_count']} 英雄 · {m['item_count']} 装备 · {m['augment_count']} 海克斯 · "
        f"{m['total_matches']:,} 场统计"
    )


if __name__ == "__main__":
    main()
