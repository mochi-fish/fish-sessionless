#!/bin/bash
# fish-entry.sh —— fish-dsh 容器的入口（PID 1 是 compose 的 init: true 带的 tini）。
#
# 起：dsh --profile $FISH_DSH_PROFILE --no-open --host $FISH_DSH_HOST --port $FISH_DSH_PORT [--trusted-host …]
#     DSH_TELEMETRY_MODE=DISABLED 强制；DSH_PERMISSION_MODE 缺省 danger-full-access
#     （一轮永远不会卡在等人点批准上。边界是容器、只放行几个口的转发和出网代理、证据账插件的门）。
# 停（收到 TERM/INT，或者 dsh 自己退了）：
#   1. 先给 dsh 发 TERM，最多等 FISH_STOP_DSH_WAIT_S 秒（缺省 15），过了就 KILL；
#   2. 再找压缩代理（dsh 分离出去的 node 进程：命令行里有 /trillion-context/（也认 fork 以前的 /billion-context/、
#      bin 名 trillion-proxy）、start、--port，属主是自己；另外认 ~/.local/state 下 trillion-context、billion-context
#      两个目录里 proxy-origin 的 pid），发 TERM，等进程真的没了
#      （/proc 里没有，或者已是僵尸；不是等端口没人听），最多 FISH_STOP_PROXY_WAIT_S 秒（缺省 40），过了才 KILL；
#   3. 打一行 FISH-STOP-REPORT {json} 到 stdout，同样写进 ~/.fish-entry/last-stop.json，然后退出
#      （收到信号退 0；dsh 自己退的就退 dsh 的退出码）。
#   compose 的 stop_grace_period 要装得下：等 dsh + 5 + 等代理 + 5 秒。
# 不起的情况（打一句、睡 FISH_REFUSE_SLEEP_S 秒（缺省 300，免得重启策略刷屏）再退 78）：
#   uid 不是镜像里定的 FISH_UID；profile 名字不对或是 desktop；--host 没给或是通配地址；设了 DSH_HOME；
#   profile 没建（绝不在这里建：--from-default-profile 会整份删掉重建，见 bin/init-home.sh）。
set -u

PROFILE="${FISH_DSH_PROFILE:-fish}"
HOST="${FISH_DSH_HOST:-}"
PORT="${FISH_DSH_PORT:-3080}"
TRUSTED="${FISH_DSH_TRUSTED_HOSTS:-}"
DSH_BIN="${FISH_DSH_BIN:-dsh}"
DSH_WAIT="${FISH_STOP_DSH_WAIT_S:-15}"
PROXY_WAIT="${FISH_STOP_PROXY_WAIT_S:-40}"
REFUSE_SLEEP="${FISH_REFUSE_SLEEP_S:-300}"
WANT_UID="${FISH_UID:-1500}"
MY_UID="$(id -u)"
STATE_DIR="$HOME/.fish-entry"

export DSH_TELEMETRY_MODE=DISABLED
export DSH_PERMISSION_MODE="${DSH_PERMISSION_MODE:-danger-full-access}"

log() { printf '[fish-entry %s] %s\n' "$(date '+%Y-%m-%dT%H:%M:%S%z')" "$*"; }
refuse() { log "不起：$*"; sleep "$REFUSE_SLEEP"; exit 78; }

[ "$MY_UID" = "$WANT_UID" ] || refuse "uid 是 $MY_UID，不是 $WANT_UID"
[[ "$PROFILE" =~ ^[a-z][a-z0-9-]{0,31}$ ]] || refuse "profile 名字只认小写字母开头的 [a-z0-9-]（给的是 $PROFILE）"
[ "$PROFILE" != desktop ] || refuse "desktop 这个 profile 名留给桌面版，命令行不能用"
[ -n "$HOST" ] || refuse "没给 FISH_DSH_HOST（--host 必须是一个具体地址）"
case "$HOST" in 0.0.0.0|::|'*') refuse "--host 不能是通配地址";; esac
[[ "$PORT" =~ ^[0-9]{1,5}$ ]] || refuse "FISH_DSH_PORT 不是端口号"
[ -z "${DSH_HOME:-}" ] || refuse "设了 DSH_HOME；证据账要求 DSH_HOME 就是 ~/.dsh，这里不设"
[ -f "$HOME/.dsh/profiles/$PROFILE/package.json" ] || refuse "profile $PROFILE 还没建（先在宿主上跑 bin/init-home.sh）"
case "$DSH_PERMISSION_MODE" in read-only|workspace-write|danger-full-access) ;; *) refuse "DSH_PERMISSION_MODE=$DSH_PERMISSION_MODE 不认";; esac

mkdir -p "$HOME/workspace" "$STATE_DIR" || refuse "建不了 $HOME/workspace"
cd "$HOME/workspace" || refuse "进不了 $HOME/workspace"

ARGS=(--profile "$PROFILE" --no-open --host "$HOST" --port "$PORT")
if [ -n "$TRUSTED" ]; then
  IFS=',' read -r -a _th <<< "$TRUSTED"
  for h in "${_th[@]}"; do
    [[ "$h" =~ ^[A-Za-z0-9.:-]{1,253}$ ]] || refuse "FISH_DSH_TRUSTED_HOSTS 里有认不出的一项"
    ARGS+=(--trusted-host "$h")
  done
fi

# ---- 进程工具（只看 /proc，镜像里没有 ps） ----
pid_gone() { # 0 = 已经没了（不存在或是僵尸）
  local p="$1" st
  [ -d "/proc/$p" ] || return 0
  st="$(sed -n 's/^State:[[:space:]]*\([A-Z]\).*/\1/p' "/proc/$p/status" 2>/dev/null)"
  [ -z "$st" ] && return 0
  [ "$st" = Z ] && return 0
  return 1
}
pid_uid() { sed -n 's/^Uid:[[:space:]]*\([0-9]*\).*/\1/p' "/proc/$1/status" 2>/dev/null; }
pid_cmd() { tr '\0' ' ' < "/proc/$1/cmdline" 2>/dev/null; }
is_proxy_pid() { # 命令行形如：node …/@mochi-fish/trillion-context/dist/index.js start --host 127.0.0.1 --port 18787
  local p="$1" c
  [ "$p" != "$$" ] || return 1
  [ "$(pid_uid "$p")" = "$MY_UID" ] || return 1
  pid_gone "$p" && return 1
  c="$(pid_cmd "$p")"
  case "$c" in *"/trillion-context/"*|*"/billion-context/"*|*"/trillion-proxy "*) ;; *) return 1;; esac
  case " $c " in *" start "*) ;; *) return 1;; esac
  case " $c " in *" --port "*) ;; *) return 1;; esac
  return 0
}
find_proxy_pids() {
  local d p seen=" "
  local f
  for f in "$HOME/.local/state/trillion-context/proxy-origin" "$HOME/.local/state/billion-context/proxy-origin"; do
    [ -f "$f" ] || continue
    p="$(sed -n 's/.*"pid"[[:space:]]*:[[:space:]]*\([0-9][0-9]*\).*/\1/p' "$f" 2>/dev/null | head -1)"
    case "$seen" in *" $p "*) continue;; esac
    if [ -n "$p" ] && is_proxy_pid "$p"; then seen="$seen$p "; fi
  done
  for d in /proc/[0-9]*; do
    p="${d#/proc/}"
    case "$seen" in *" $p "*) continue;; esac
    if is_proxy_pid "$p"; then seen="$seen$p "; fi
  done
  # 故意不加引号：把多余的空格压掉
  # shellcheck disable=SC2086
  echo $seen
}
wait_gone() { # wait_gone <seconds> <pid...>  → 0 全没了，1 超时
  local limit="$1"; shift
  local deadline=$(( $(date +%s%3N) + limit * 1000 )) p left
  while :; do
    left=0
    for p in "$@"; do pid_gone "$p" || left=1; done
    [ "$left" = 0 ] && return 0
    [ "$(date +%s%3N)" -ge "$deadline" ] && return 1
    sleep 0.2
  done
}

DSH_PID=""
STOPPING=0
REASON=""
LAST_DSH_RC=""

stop_all() {
  local dsh_rc="${1:-}" t0 t1 dsh_killed=false proxy_pids p items="" sep="" killed=false exited
  t0=$(date +%s%N)
  # 1. dsh
  if [ -n "$DSH_PID" ] && ! pid_gone "$DSH_PID"; then
    log "给 dsh（pid $DSH_PID）发 TERM，最多等 ${DSH_WAIT}s"
    kill -TERM "$DSH_PID" 2>/dev/null
    if ! wait_gone "$DSH_WAIT" "$DSH_PID"; then
      log "dsh ${DSH_WAIT}s 没退，KILL"
      kill -KILL "$DSH_PID" 2>/dev/null
      dsh_killed=true
      wait_gone 5 "$DSH_PID"
    fi
  fi
  if [ -n "$DSH_PID" ] && [ -z "$dsh_rc" ] && pid_gone "$DSH_PID"; then wait "$DSH_PID" 2>/dev/null; dsh_rc=$?; fi
  t1=$(date +%s%N)
  local dsh_ms=$(( (t1 - t0) / 1000000 ))
  # 2. 压缩代理
  proxy_pids="$(find_proxy_pids)"
  t0=$(date +%s%N)
  if [ -n "$proxy_pids" ]; then
    log "给代理（pid $proxy_pids）发 TERM，等进程真的退出，最多 ${PROXY_WAIT}s"
    for p in $proxy_pids; do kill -TERM "$p" 2>/dev/null; done
    # shellcheck disable=SC2086
    if ! wait_gone "$PROXY_WAIT" $proxy_pids; then
      for p in $proxy_pids; do
        if ! pid_gone "$p"; then log "代理 pid $p ${PROXY_WAIT}s 没退，KILL"; kill -KILL "$p" 2>/dev/null; killed=true; fi
      done
      # shellcheck disable=SC2086
      wait_gone 5 $proxy_pids
    fi
  else
    log "没找到代理进程"
  fi
  t1=$(date +%s%N)
  local proxy_ms=$(( (t1 - t0) / 1000000 ))
  for p in $proxy_pids; do
    exited=true; pid_gone "$p" || exited=false
    items="$items$sep{\"pid\":$p,\"exited\":$exited}"; sep=","
  done
  local report
  report="{\"at\":\"$(date '+%Y-%m-%dT%H:%M:%S%z')\",\"reason\":\"$REASON\",\"dshPid\":${DSH_PID:-null},\"dshExit\":${dsh_rc:-null},\"dshKilled\":$dsh_killed,\"dshStopMs\":$dsh_ms,\"proxies\":[$items],\"proxyKilled\":$killed,\"proxyStopMs\":$proxy_ms}"
  printf 'FISH-STOP-REPORT %s\n' "$report"
  printf '%s\n' "$report" > "$STATE_DIR/last-stop.json.tmp" 2>/dev/null && mv -f "$STATE_DIR/last-stop.json.tmp" "$STATE_DIR/last-stop.json" 2>/dev/null
  LAST_DSH_RC="${dsh_rc:-1}"
}

# shellcheck disable=SC2317 # 由下面的 trap 调用
on_signal() {
  [ "$STOPPING" = 1 ] && return
  STOPPING=1
  REASON="signal-$1"
  log "收到 $1，开始停"
  stop_all
  exit 0
}
trap 'on_signal TERM' TERM
trap 'on_signal INT' INT

log "起 dsh：profile $PROFILE，监听 $HOST:$PORT，DSH_PERMISSION_MODE=$DSH_PERMISSION_MODE，遥测关"
"$DSH_BIN" "${ARGS[@]}" &
DSH_PID=$!
printf '{"at":"%s","dshPid":%s}\n' "$(date '+%Y-%m-%dT%H:%M:%S%z')" "$DSH_PID" > "$STATE_DIR/started.json" 2>/dev/null

# wait 会被收到的信号打断（trap 里 exit），所以这里拿到的就是 dsh 自己退出。
wait "$DSH_PID"
rc=$?
if [ "$STOPPING" = 0 ]; then
  STOPPING=1
  REASON="dsh-exited"
  log "dsh 自己退了（退出码 $rc），先把代理停干净再退"
  stop_all "$rc"
  exit "$rc"
fi
exit "${LAST_DSH_RC:-0}"
