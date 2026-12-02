#!/bin/bash
# lib.sh —— bin/ 下各脚本共用的几样（只被 source，不单独跑）。
#   - 读 .env：自己解析（KEY=值、单引号 / 双引号包着的值、行尾 # 注释），不 source、不展开变量；
#   - 统一的一次性容器参数：她的 uid、不带任何能力、no-new-privileges；
#   - 记录目录、镜像 ID 的核对、compose 的调用。
# 约定：root 只起容器、建空目录、读记录；她的家目录里的东西一律在一次性容器里以她的 uid 读写（root 不顺着她能改的路径写）。

DEPLOY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
declare -gA FISH_ENV=()

log() { printf '[%s %s] %s\n' "${0##*/}" "$(date '+%Y-%m-%dT%H:%M:%S%z')" "$*"; }
die() { printf '[%s] 停：%s\n' "${0##*/}" "$*" >&2; exit "${2:-2}"; }

need_root() { [ "$(id -u)" = 0 ] || die "要 root（或者能操作 docker、能建 FISH_DATA 下目录的用户）"; }

load_env() {
  local f="${FISH_ENV_FILE:-$DEPLOY_DIR/.env}" line k v n=0
  [ -f "$f" ] || die "没有 $f（cp .env.example .env 再改）"
  while IFS= read -r line || [ -n "$line" ]; do
    n=$((n + 1))
    line="${line%$'\r'}"
    [[ "$line" =~ ^[[:space:]]*(#|$) ]] && continue
    [[ "$line" =~ ^[[:space:]]*([A-Za-z_][A-Za-z0-9_]*)=(.*)$ ]] || die "$f 第 $n 行认不出（要 KEY=值）"
    k="${BASH_REMATCH[1]}"
    v="${BASH_REMATCH[2]}"
    v="${v#"${v%%[![:space:]]*}"}"
    if [[ "$v" =~ ^\'([^\']*)\'[[:space:]]*(#.*)?$ ]]; then
      v="${BASH_REMATCH[1]}"
    elif [[ "$v" =~ ^\"([^\"]*)\"[[:space:]]*(#.*)?$ ]]; then
      v="${BASH_REMATCH[1]}"
    else
      [[ "$v" == \#* ]] && v=""
      v="${v%%[[:space:]]#*}"
      v="${v%"${v##*[![:space:]]}"}"
      case "$v" in *\'*|*\"*) die "$f 第 $n 行：引号要把整个值包起来";; esac
    fi
    case "$v" in *'$'*) die "$f 第 $n 行：值里不要用 \$（compose 会当变量展开）";; esac
    FISH_ENV[$k]="$v"
  done < "$f"
}

env_get() { printf '%s' "${FISH_ENV[$1]-${2-}}"; }
env_req() {
  local v="${FISH_ENV[$1]-}"
  [ -n "$v" ] || die ".env 里没设 $1"
  printf '%s' "$v"
}

# 常用的值（load_env 之后调）
common_env() {
  FISH_NAME="$(env_req FISH_NAME)"
  [[ "$FISH_NAME" =~ ^[a-z][a-z0-9]{0,7}$ ]] || die "FISH_NAME 要 1–8 个小写字母数字、字母开头"
  FISH_DATA="$(env_req FISH_DATA)"
  [[ "$FISH_DATA" =~ ^/[A-Za-z0-9._/-]+$ ]] && [[ "$FISH_DATA" != *..* ]] || die "FISH_DATA 要是一个简单的绝对路径"
  FISH_IMAGE="$(env_req FISH_IMAGE)"
  FISH_UID="$(env_req FISH_UID)"
  FISH_GID="$(env_req FISH_GID)"
  [[ "$FISH_UID" =~ ^[1-9][0-9]{2,5}$ ]] && [[ "$FISH_GID" =~ ^[1-9][0-9]{2,5}$ ]] || die "FISH_UID / FISH_GID 要是 100 以上的数"
  FISH_DSH_PROFILE="$(env_req FISH_DSH_PROFILE)"
  [[ "$FISH_DSH_PROFILE" =~ ^[a-z][a-z0-9-]{0,31}$ ]] && [ "$FISH_DSH_PROFILE" != desktop ] || die "FISH_DSH_PROFILE 不对（小写字母开头，不能叫 desktop）"
  FISH_TZ="$(env_get TZ UTC)"
  DSH_CTR="$FISH_NAME-dsh"
  HOME_DIR="$FISH_DATA/home"
  PKGS_DIR="$FISH_DATA/pkgs"
  REC_ROOT="$FISH_DATA/records"
  export FISH_NAME FISH_DATA FISH_IMAGE FISH_UID FISH_GID FISH_DSH_PROFILE FISH_TZ DSH_CTR HOME_DIR PKGS_DIR REC_ROOT
}

dc() { docker compose --project-directory "$DEPLOY_DIR" --env-file "${FISH_ENV_FILE:-$DEPLOY_DIR/.env}" -f "$DEPLOY_DIR/compose.yaml" "$@"; }

ctr_running() { [ "$(docker inspect -f '{{.State.Running}}' "$1" 2>/dev/null)" = true ]; }

# 镜像要是 build-image.sh 记下的那个
check_image() {
  local id
  id="$(docker image inspect -f '{{.Id}}' "$FISH_IMAGE" 2>/dev/null)" || die "没有镜像 $FISH_IMAGE（先跑 bin/build-image.sh）"
  [ -f "$REC_ROOT/image.id" ] || die "没有 $REC_ROOT/image.id（先跑 bin/build-image.sh）"
  [ "$id" = "$(cat "$REC_ROOT/image.id")" ] || die "镜像 $FISH_IMAGE 的 ID 和 records/image.id 不一样（别处改过这个 tag？）"
}

# 新的记录目录：属主是她（一次性容器往里写），root 之后只经文件描述符写日志
new_records() {
  local kind="$1" ts
  ts="$(date +%Y%m%d-%H%M%S)"
  install -d -m 0755 "$REC_ROOT"
  REC="$REC_ROOT/$kind-$ts"
  [ ! -e "$REC" ] || die "$REC 已经在了"
  install -d -o "$FISH_UID" -g "$FISH_GID" -m 0750 "$REC"
  # shellcheck disable=SC2034 # STAMP 给引用这个文件的脚本用
  STAMP="$ts"
}

# 一次性容器的统一参数（后面接 -v / -e / --entrypoint / 镜像 / 命令）
oneoff_args() {
  # shellcheck disable=SC2034 # ONEOFF 给引用这个文件的脚本用
  ONEOFF=(--rm --init --user "$FISH_UID:$FISH_GID" --cap-drop ALL --security-opt no-new-privileges:true
    -e HOME=/var/lib/fish -e TZ="$FISH_TZ" -e DSH_TELEMETRY_MODE=DISABLED -e FISH_UID="$FISH_UID" -e FISH_DSH_PROFILE="$FISH_DSH_PROFILE")
}

# 家目录（和里面几层）不能是符号链接；在就要是她的
check_home_tree() {
  local x
  [ ! -L "$HOME_DIR" ] || die "$HOME_DIR 是符号链接"
  [ -d "$HOME_DIR" ] || die "$HOME_DIR 不在"
  [ "$(stat -c '%u:%g' "$HOME_DIR")" = "$FISH_UID:$FISH_GID" ] || die "$HOME_DIR 的属主不是 $FISH_UID:$FISH_GID"
  for x in workspace .dsh .dsh/profiles .dsh/fish-bridge .config .dsh-fish .dsh-fish-ledger; do
    [ ! -L "$HOME_DIR/$x" ] || die "$HOME_DIR/$x 是符号链接"
  done
}

# 等她空闲：会话文件（~/.dsh/sessions 下）静了 IDLE_QUIET_S 秒（缺省 30），而且桥的状态目录里没有防抖攒着没送的。
# 只看修改时间、不读内容；find 不跟符号链接。最多等 IDLE_GIVEUP_S 秒（缺省 600），等不到退 3（什么都没动）。
newest_session() { find "$HOME_DIR/.dsh/sessions" -type f -printf '%T@\n' 2>/dev/null | sort -n | tail -n 1 | cut -d. -f1; }
wait_idle() {
  local quiet_s="${IDLE_QUIET_S:-30}" giveup="${IDLE_GIVEUP_S:-600}" start now ns pend last=0
  start="$(date +%s)"
  while :; do
    now="$(date +%s)"
    ns="$(newest_session)"; ns="${ns:-0}"
    pend=0; [ -e "$HOME_DIR/.dsh/fish-bridge/local-bridge.debounce-pending.json" ] && pend=1
    if [ $(( now - ns )) -ge "$quiet_s" ] && [ "$pend" = 0 ]; then
      log "她空闲：会话文件 $(( now - ns )) 秒没动，没有攒着没送的（等了 $(( now - start )) 秒）"
      return 0
    fi
    [ $(( now - start )) -ge "$giveup" ] && { log "等了 ${giveup} 秒她还在忙"; return 3; }
    if [ $(( now - last )) -ge 30 ]; then log "等她空闲：会话文件 $(( now - ns )) 秒没动，攒着=$pend"; last=$now; fi
    sleep 2
  done
}

# 停她的 DSH 容器（入口脚本会先停 dsh、再停压缩代理），然后核她停干净了
stop_dsh() {
  dc stop -t 60 dsh > /dev/null 2>&1 || true
  ctr_running "$DSH_CTR" && die "$DSH_CTR 停不下来"
  local rep
  rep="$(docker logs --since 5m "$DSH_CTR" 2>&1 | grep -a 'FISH-STOP-REPORT' | tail -n 1 || true)"
  [ -n "$rep" ] && log "停机报告：${rep#*FISH-STOP-REPORT }"
  return 0
}

# 起她的 DSH 容器，等健康（DSH 的口在听）。最多 START_WAIT_S 秒（缺省 300）
start_dsh() {
  local wait="${START_WAIT_S:-300}" t0 h
  dc up -d dsh > /dev/null || die "docker compose up 失败"
  t0="$(date +%s)"
  while :; do
    h="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$DSH_CTR" 2>/dev/null || echo missing)"
    [ "$h" = healthy ] && { log "$DSH_CTR healthy"; return 0; }
    [ $(( $(date +%s) - t0 )) -ge "$wait" ] && { log "$DSH_CTR ${wait} 秒还不健康（$h）"; return 1; }
    sleep 5
  done
}
