#!/usr/bin/env bash
# 统一的 compose 入口：密钥文件存在就带上 --env-file，否则用 compose 文件里的默认值。
#
#   deploy/scripts/compose.sh up -d --build
#   ENV_FILE=/var/jenkins_home/aramhex-web.env deploy/scripts/compose.sh ps
#
# 为什么不让 compose 自己读 deploy/.env：Jenkins 工作区每次构建前会被 git clean -fdx 清掉，
# 放工作区里的 .env 活不过一次构建；frp token 这类东西应该放在工作区外。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

env_args=()
if [[ -n "${ENV_FILE:-}" ]]; then
  if [[ -f "$ENV_FILE" ]]; then
    env_args=(--env-file "$ENV_FILE")
  else
    echo "提示：ENV_FILE=$ENV_FILE 不存在，本次只用 compose 默认值（不会起 frpc 隧道）" >&2
  fi
fi

# 注意：macOS 自带 bash 3.2 下，空数组在 set -u 里展开会报 unbound variable，所以分两支写
if [[ ${#env_args[@]} -gt 0 ]]; then
  exec docker compose "${env_args[@]}" -f "$ROOT/deploy/docker-compose.yml" "$@"
fi
exec docker compose -f "$ROOT/deploy/docker-compose.yml" "$@"
