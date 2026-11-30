#!/bin/bash
# gate.sh —— 看 / 改证据账插件的门（她家目录里的 ~/.dsh-fish-ledger/gate.json）。插件每分钟现读，不用重启 DSH。
#   sudo bin/gate.sh show
#   sudo bin/gate.sh enforce|audit|off                  enforce 真挡；audit 只记不挡（急停）；off 不判
#   sudo ALLOW_TOOLS=acp_status,web_fetch bin/gate.sh enforce   同时整份换掉放行的工具（acp_status 必须在）
# 在一次性容器里以她的 uid 改（不带网）；改之前旧的存成 gate.json.bak-<时间>，记录在 records/gate-<时间>/。
set -euo pipefail
. "$(dirname "$0")/lib.sh"
need_root
load_env
common_env
check_image
check_home_tree
ACT="${1:-}"
case "$ACT" in
  show) ARGS=(--show) ;;
  enforce|audit|off) ARGS=(--mode "$ACT") ;;
  *) die "用法：bin/gate.sh show|enforce|audit|off（可加 ALLOW_TOOLS=a,b）" ;;
esac
if [ -n "${ALLOW_TOOLS:-}" ]; then
  [ "$ACT" != show ] || die "show 不带 ALLOW_TOOLS"
  ARGS+=(--allow-tools "$ALLOW_TOOLS")
fi
oneoff_args
if [ "$ACT" = show ]; then
  docker run "${ONEOFF[@]}" --network none -v "$HOME_DIR":/var/lib/fish:ro --entrypoint node "$FISH_IMAGE" /opt/fish/bin/fish-gate.mjs "${ARGS[@]}"
  exit $?
fi
new_records gate
docker run "${ONEOFF[@]}" --network none -e FISH_RECORDS_DIR=/records -v "$HOME_DIR":/var/lib/fish -v "$REC":/records \
  --entrypoint node "$FISH_IMAGE" /opt/fish/bin/fish-gate.mjs "${ARGS[@]}"
log "改好了（插件一分钟内读到）。记录：$REC"
