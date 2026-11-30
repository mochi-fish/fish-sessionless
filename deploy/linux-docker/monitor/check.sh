#!/bin/bash
# check.sh —— 只读巡检（monitor/check.py）的外壳：同一时间只跑一份（flock），结果写进 $FISH_DATA/monitor/。
#   sudo monitor/check.sh [--quiet]       （要能用 docker；cron 的写法见 cron.example）
# 退出码：0 全过；1 有没过的（看 latest.json 的 checks）；2 锁被占着或运行环境不对。
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
QUIET=""
for a in "$@"; do
  case "$a" in
    --quiet|-q) QUIET=--quiet ;;
    *) echo "usage: $0 [--quiet]" >&2; exit 2 ;;
  esac
done
command -v python3 > /dev/null || { echo "fish-check: 要 python3" >&2; exit 2; }
command -v docker > /dev/null || { echo "fish-check: 要 docker" >&2; exit 2; }
LOCK="${FISH_MONITOR_LOCK:-/run/lock/fish-monitor-check.lock}"
if [ -d "$(dirname "$LOCK")" ] && [ -w "$(dirname "$LOCK")" ]; then
  exec 9> "$LOCK"
  flock -n 9 || { [ -n "$QUIET" ] || echo "fish-check: busy (lock held)" >&2; exit 2; }
fi
exec python3 "$HERE/check.py" $QUIET
