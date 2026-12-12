#!/usr/bin/env bash
# 把桌面端安装包发布到 NAS 上官网容器的 releases 命名卷，官网就能用 /download/<文件> 直链下载，
# 用户下载时不走 GitHub。发新包不需要重新构建镜像：往卷里拷文件即可。
#
#   scripts/publish_release.sh                      # 取 ../aramhex 最新的 test.* 标签
#   scripts/publish_release.sh test.34              # 指定标签
#   scripts/publish_release.sh test.34 --fetch-only # 只下载 + 校验到本地，不碰 NAS
#   scripts/publish_release.sh test.34 --prune      # 发布后清掉卷里的旧版本安装包
#
# 流程：GitHub Release 下载（多连接分段）→ 按 SHA256SUMS.txt 校验 → 生成 releases.json
#       → scp 到 NAS → docker cp 进容器卷 → 校验 /api/releases 与直链响应头
#
# 为什么分段下载：GitHub 到国内单连接只有 ~50KB/s（136MB 要 45 分钟），16 个连接能到 ~700KB/s。
#
# 可用环境变量改默认值：
#   APP_REPO     桌面端仓库路径，默认 ../aramhex
#   GITHUB_REPO  默认 WUYUPENGG/braum-bro
#   STAGING      本地暂存目录，默认 ~/.cache/aramhex-releases
#   JOBS         并行分段数，默认 16
#   NAS_HOST     默认 192.168.31.159
#   NAS_USER     默认 wuyupeng123
#   CONTAINER    默认 aramhex-web
#   NAS_URL      内网校验地址，默认 http://$NAS_HOST:18080
#   PUBLIC_URL   可选，例如 https://www.haidouhub.cn；填了会再校验一次公网直链
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP_REPO="${APP_REPO:-$ROOT/../aramhex}"
STAGING="${STAGING:-$HOME/.cache/aramhex-releases}"
JOBS="${JOBS:-16}"
NAS_HOST="${NAS_HOST:-192.168.31.159}"
NAS_USER="${NAS_USER:-wuyupeng123}"
CONTAINER="${CONTAINER:-aramhex-web}"
NAS_URL="${NAS_URL:-http://$NAS_HOST:18080}"
PUBLIC_URL="${PUBLIC_URL:-}"

TAG=""
FETCH_ONLY=0
PRUNE=0
for arg in "$@"; do
  case "$arg" in
    --fetch-only) FETCH_ONLY=1 ;;
    --prune) PRUNE=1 ;;
    -*) echo "未知参数：$arg" >&2; exit 2 ;;
    *) [[ -z "$TAG" ]] || { echo "标签只能给一个" >&2; exit 2; }; TAG="$arg" ;;
  esac
done

if [[ -z "$TAG" ]]; then
  TAG="$(git -C "$APP_REPO" tag -l 'test.*' | sort -V | tail -1)"
fi
[[ -n "$TAG" ]] || { echo "没找到 test.* 标签，请显式传入，例如：$0 test.34" >&2; exit 1; }

# 版本号规则见 lolhex/__init__.py：基础版本 + 测试标签后缀
BASE_VERSION="$(sed -n 's/^__version__ = "\(.*\)"/\1/p' "$APP_REPO/lolhex/__init__.py" 2>/dev/null | head -1)"
BASE_VERSION="${BASE_VERSION:-1.3.0}"
VERSION="$BASE_VERSION-$TAG"
SLUG=BraumBro
if [[ "$TAG" =~ ^test\.([0-9]+)$ ]] && (( 10#${BASH_REMATCH[1]} < 37 )); then
  SLUG=AramHex
  GITHUB_REPO="${GITHUB_REPO:-WUYUPENGG/aramhex}"
fi
GITHUB_REPO="${GITHUB_REPO:-WUYUPENGG/braum-bro}"
ASSET="$SLUG-Portable-$VERSION.zip"
RELEASE_URL="https://github.com/$GITHUB_REPO/releases/download/$TAG"
STAGE_DIR="$STAGING/$TAG"

file_size() { stat -f%z "$1" 2>/dev/null || stat -c%s "$1" 2>/dev/null || echo 0; }

fetch() { # url output
  # --retry-all-errors：GitHub 到国内经常直接被重置连接（curl 35），默认的 --retry 不覆盖这种错误
  curl -fsSL --retry 8 --retry-delay 3 --retry-all-errors --connect-timeout 20 -o "$2" "$1"
}

# 分段续传：每段记已下字节数，断了就从断点接着要 Range
fetch_chunk() { # url file start end
  local url="$1" f="$2" s="$3" e="$4"
  local want=$(( e - s + 1 )) have=0 now=0 tries=0 code=""
  while :; do
    have=0
    [[ -f "$f" ]] && have="$(file_size "$f")"
    [[ "$have" -ge "$want" ]] && return 0
    : > "$f.tmp"
    code="$(curl -sL --connect-timeout 20 --speed-limit 1024 --speed-time 30 \
      -r "$(( s + have ))-$e" -o "$f.tmp" -w '%{http_code}' "$url" || true)"
    if [[ "$code" == "206" ]]; then
      cat "$f.tmp" >> "$f"
    elif [[ "$code" == "200" ]]; then
      rm -f "$f.tmp"
      echo "服务器忽略了 Range（返回 200 整文件），放弃分段下载" >&2
      return 1
    fi
    rm -f "$f.tmp"
    now="$(file_size "$f")"
    [[ "$now" -ge "$want" ]] && return 0
    if [[ "$now" -eq "$have" ]]; then
      tries=$(( tries + 1 ))
      if [[ "$tries" -ge 20 ]]; then
        echo "分段 $f 连续 20 次没有进展（HTTP ${code}），已保留断点，重跑同一条命令即可续传" >&2
        return 1
      fi
      # 连接被重置（HTTP 000）时多等一会儿再试，GitHub 到国内经常这样
      sleep 5
    else
      tries=0
      sleep 2
    fi
  done
}

fetch_parallel() { # url output size
  local url="$1" out="$2" size="$3"
  # 单独一行：local 的所有参数会先整体展开，再赋值，写在同一行里 $out 还是未定义（set -u 会报错）
  local part_dir="$out.parts"
  local chunk=$(( (size + JOBS - 1) / JOBS )) i=0 s=0 e=0 pids="" p="" fail=0
  mkdir -p "$part_dir"
  while [[ $i -lt $JOBS ]]; do
    s=$(( i * chunk ))
    e=$(( s + chunk - 1 ))
    [[ "$e" -ge "$size" ]] && e=$(( size - 1 ))
    [[ "$s" -ge "$size" ]] && break
    # 名字补零，保证 cat part_* 时按 000、001、…、015 的顺序拼接
    ( fetch_chunk "$url" "$part_dir/part_$(printf '%03d' "$i")" "$s" "$e" ) &
    pids="$pids $!"
    i=$(( i + 1 ))
  done
  for p in $pids; do
    wait "$p" || fail=1
  done
  [[ "$fail" -eq 0 ]] || return 1
  # 按分段序号拼，不用 part_* 通配：中断时可能留下 part_xxx.tmp，通配会把它也拼进去
  : > "$out"
  local n=0
  while [[ $n -lt $i ]]; do
    cat "$part_dir/part_$(printf '%03d' "$n")" >> "$out"
    n=$(( n + 1 ))
  done
  [[ "$(file_size "$out")" -eq "$size" ]] || { echo "拼接后大小不对：$(file_size "$out") != $size" >&2; return 1; }
  rm -rf "$part_dir"
}

echo "标签 $TAG · 版本 $VERSION"
echo "产物 $ASSET"
mkdir -p "$STAGE_DIR"

echo "① 下载 SHA256SUMS.txt"
fetch "$RELEASE_URL/SHA256SUMS.txt" "$STAGE_DIR/SHA256SUMS.txt"
# 校验文件是 Windows 上生成的，结尾是 CRLF，awk 的 $2 会带上 \r
EXPECTED="$(tr -d '\r' < "$STAGE_DIR/SHA256SUMS.txt" | awk -v n="$ASSET" '$2 == n { print $1 }')"
[[ -n "$EXPECTED" ]] || { echo "SHA256SUMS.txt 里没有 $ASSET 的校验值" >&2; exit 1; }

if [[ ! -f "$STAGE_DIR/$ASSET" ]] || [[ "$(shasum -a 256 "$STAGE_DIR/$ASSET" | awk '{print $1}')" != "$EXPECTED" ]]; then
  rm -f "$STAGE_DIR/$ASSET"
  echo "② 下载 ${ASSET}（$JOBS 个连接）"
  SIZE="$(curl -fsSIL --retry 8 --retry-delay 3 --retry-all-errors --connect-timeout 20 "$RELEASE_URL/$ASSET" | awk 'tolower($1) == "content-length:" { print $2 }' | tail -1 | tr -d '\r')"
  [[ -n "$SIZE" && "$SIZE" -gt 0 ]] || { echo "拿不到文件大小" >&2; exit 1; }
  echo "   大小 $SIZE 字节"
  fetch_parallel "$RELEASE_URL/$ASSET" "$STAGE_DIR/$ASSET" "$SIZE"
else
  echo "② 本地已有且校验通过，跳过下载"
fi

echo "③ 校验 SHA-256"
ACTUAL="$(shasum -a 256 "$STAGE_DIR/$ASSET" | awk '{print $1}')"
if [[ "$ACTUAL" != "$EXPECTED" ]]; then
  echo "校验失败：$ACTUAL != $EXPECTED" >&2
  rm -f "$STAGE_DIR/$ASSET"
  exit 1
fi
echo "   $ACTUAL"

echo "④ 生成 releases.json"
python3 - "$STAGE_DIR" "$VERSION" "$TAG" "$GITHUB_REPO" "$ASSET" <<'PY'
import datetime, hashlib, json, os, sys

stage, version, tag, repo, asset = sys.argv[1:6]

def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()

files = []
for name in (asset, "SHA256SUMS.txt"):
    p = os.path.join(stage, name)
    files.append({"name": name, "size": os.path.getsize(p), "sha256": sha256(p)})

manifest = {
    "version": version,
    "tag": tag,
    "published_at": datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
    "source": f"https://github.com/{repo}/releases/tag/{tag}",
    "files": files,
}
with open(os.path.join(stage, "releases.json"), "w", encoding="utf-8") as f:
    json.dump(manifest, f, ensure_ascii=False, indent=2)
    f.write("\n")
print("   ", json.dumps(manifest, ensure_ascii=False))
PY

if [[ "$FETCH_ONLY" -eq 1 ]]; then
  echo "已下载并校验到 ${STAGE_DIR}（--fetch-only，未上传 NAS）"
  exit 0
fi

echo "⑤ 上传到 $NAS_USER@$NAS_HOST 的 $CONTAINER:/app/data/releases/"
REMOTE_TMP="/tmp/aramhex-releases-$$"
ssh -o BatchMode=yes "$NAS_USER@$NAS_HOST" "mkdir -p '$REMOTE_TMP'"
scp -q "$STAGE_DIR/$ASSET" "$STAGE_DIR/SHA256SUMS.txt" "$STAGE_DIR/releases.json" "$NAS_USER@$NAS_HOST:$REMOTE_TMP/"

# docker cp 会保留源文件的属主（不是容器里的 node），所以拷完统一 chown + 644
ssh -o BatchMode=yes "$NAS_USER@$NAS_HOST" bash -s "$REMOTE_TMP" "$CONTAINER" "$ASSET" "$PRUNE" <<'EOS'
set -euo pipefail
remote_tmp="$1"; container="$2"; asset="$3"; prune="$4"
if ! docker inspect "$container" >/dev/null 2>&1; then
  echo "容器 $container 没在跑：先部署带 releases 卷的新镜像（deploy/scripts/deploy.sh）" >&2
  exit 1
fi
for f in "$asset" SHA256SUMS.txt releases.json; do
  docker cp "$remote_tmp/$f" "$container:/app/data/releases/"
done
docker exec -u 0 "$container" sh -c 'chown node:node /app/data/releases/* && chmod 644 /app/data/releases/*'
if [ "$prune" = "1" ]; then
  docker exec -u 0 "$container" sh -c "cd /app/data/releases && ls -1 | grep -vxF -e '$asset' -e SHA256SUMS.txt -e releases.json | xargs -r rm -f"
fi
rm -rf "$remote_tmp"
EOS

echo "⑥ 校验"
check() { # base_url
  local base="$1"
  curl -fsS --max-time 20 "$base/api/releases" | python3 -c '
import json, sys
d = json.load(sys.stdin)
print("   /api/releases:", d.get("version"), [f["name"] + " (" + str(f["size"]) + ")" for f in d["files"]])
'
  # 只取 1 个字节：确认直链通、Range 正常，不把整个包拉下来
  curl -fsS --max-time 20 -r 0-0 -o /dev/null -D - "$base/download/$ASSET" \
    | awk 'NR == 1 || tolower($1) ~ /^(content-range|content-disposition|accept-ranges):/ { print "   " $0 }' | tr -d '\r'
}
echo "  内网 $NAS_URL"
check "$NAS_URL"
if [[ -n "$PUBLIC_URL" ]]; then
  echo "  公网 $PUBLIC_URL"
  check "$PUBLIC_URL"
fi

echo "完成：$ASSET 已发布，直链 ${PUBLIC_URL:-$NAS_URL}/download/$ASSET"
