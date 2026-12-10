#!/usr/bin/env bash
# 一键构建并启动官网容器（NAS 与本机通用）。
#
#   deploy/scripts/deploy.sh              # 构建 + 启动
#   deploy/scripts/deploy.sh --no-build   # 只按现有镜像重启
#   ENV_FILE=/var/jenkins_home/aramhex-web.env deploy/scripts/deploy.sh   # 密钥文件放工作区外
#
# 是否连同 frpc 隧道一起起，取决于密钥文件里的 COMPOSE_PROFILES=tunnel：
#   NAS 生产  → 有密钥文件且设了 tunnel，web + frpc 都起
#   本机验证  → 没有 deploy/.env（也没有 ENV_FILE），只有 web
#
# 需要：Docker + Docker Compose v2。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

args=(up -d --remove-orphans)
[[ "${1:-}" == "--no-build" ]] || args+=(--build)

"$ROOT/deploy/scripts/compose.sh" "${args[@]}"

"$ROOT/deploy/scripts/healthcheck.sh" 60

"$ROOT/deploy/scripts/compose.sh" ps
echo
echo "内网/本机调试入口： http://$("$ROOT/deploy/scripts/compose.sh" port web 8080 | head -1 | tr -d '[]')/"
