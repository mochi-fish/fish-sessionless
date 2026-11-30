#!/bin/bash
# estop.sh —— 急停。
#   sudo bin/estop.sh            只停她的 DSH（入口脚本先停 dsh、再停压缩代理并等它真退出；最多 60 秒）
#   sudo ALL=1 bin/estop.sh      连转发和出网代理一起停（她就彻底和外面断开了）
#   sudo ONEBOT=1 bin/estop.sh   再把 OneBot 容器也停掉（QQ 号下线）
# 起回来：docker compose up -d（OneBot：cd onebot && docker compose up -d）。
# 只是想让她别再用某些工具、不想停她：bin/gate.sh enforce。
set -euo pipefail
. "$(dirname "$0")/lib.sh"
need_root
load_env
common_env
log "停 $DSH_CTR"
stop_dsh
if [ "${ALL:-}" = 1 ] || [ "${ONEBOT:-}" = 1 ]; then
  log "停 $FISH_NAME-egress、$FISH_NAME-proxy"
  dc stop egress proxy > /dev/null 2>&1 || true
fi
if [ "${ONEBOT:-}" = 1 ]; then
  ob="$(env_req FISH_ONEBOT_HOST)"
  log "停 OneBot 容器 $ob"
  docker stop -t 30 "$ob" > /dev/null 2>&1 || log "停 $ob 没成（不在？）"
fi
docker ps -a --filter "name=^${FISH_NAME}-" --format '{{.Names}}\t{{.Status}}'
