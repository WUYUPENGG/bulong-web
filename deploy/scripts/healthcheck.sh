#!/usr/bin/env bash
# 容器内自检 /api/health（不依赖宿主机端口映射，Jenkins 和手动部署都能用）。
# 用法：deploy/scripts/healthcheck.sh [最多等待秒数，默认 60]
set -euo pipefail

CONTAINER="${CONTAINER:-aramhex-web}"
WAIT_SECONDS="${1:-60}"

for _ in $(seq 1 $((WAIT_SECONDS / 2))); do
  status="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$CONTAINER" 2>/dev/null || echo missing)"
  case "$status" in
    healthy)
      docker exec "$CONTAINER" node -e "
        fetch('http://127.0.0.1:8080/api/health')
          .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
          .then(j => { if (!j.ok) throw new Error('health not ok'); console.log('健康：patch=' + j.data.patch + ' seq=' + j.data.dataset_seq + ' etag=' + j.data.etag); })
          .catch(e => { console.error(e.message); process.exit(1); });
      "
      exit 0
      ;;
    unhealthy)
      echo "容器健康检查失败：$CONTAINER" >&2
      docker logs --tail 50 "$CONTAINER" >&2 || true
      exit 1
      ;;
  esac
  sleep 2
done

echo "等待 $WAIT_SECONDS 秒后容器仍未 healthy（当前：$status）" >&2
docker logs --tail 50 "$CONTAINER" >&2 || true
exit 1
