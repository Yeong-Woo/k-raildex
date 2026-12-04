#!/usr/bin/env bash
# 공개 사이트(web)는 띄우지 않고 나머지 스택만 새로 빌드·갱신한다(2026-12-04 — 공개 사이트를 내려 둔 채 개발할 때).
# - stack:up 과 같은 --env-file·프로필을 쓴다(맨 compose 로 서비스 하나만 올리면 루트 .env 값이 빠진다).
# - web 이미지도 빌드해 둔다(나중에 `pnpm stack:up` 이나 `docker start` 로 올리면 새 코드). 컨테이너는 띄우지 않고, 떠 있으면 멈춘다.
# - 터널(cloudflared)은 web 에 묶여 있어 건드리지 않는다(떠 있으면 그대로 — 공개 주소는 502).
set -euo pipefail
cd "$(dirname "$0")/.."
args=(-f docker/compose.dev.yml)
[ -f .env ] && args+=(--env-file .env)
args+=(--profile app)
services=(db s3 migrate api worker admin)
if grep -qE '^CF_ACCESS_AUD=.+' .env 2>/dev/null; then
  args+=(--profile admin-ext)
  services+=(api-admin admin-ext)
fi
docker compose "${args[@]}" build web
docker compose "${args[@]}" up -d --build --wait "${services[@]}"
docker compose "${args[@]}" stop web
