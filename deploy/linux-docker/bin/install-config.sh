#!/bin/bash
# install-config.sh —— 按 .env 和 config/ 下的模板，把配置放进她的家目录（在一次性容器里，以她的 uid，不带网）。
#   sudo bin/install-config.sh              她的 DSH 停着时用（第一次装完、或者改了 .env 以后）
#   sudo RESTART=1 bin/install-config.sh    她的 DSH 在跑：等她空闲 → 停 → 放配置 → 起 → 等健康
# 放哪些、哪些只在第一次放，见 image/bin/fish-install-config.mjs 头注释。证据账的根只在没有时建（盐一换旧账全对不上）。
# 要的秘密（都在 $FISH_DATA/secrets/，root 的、600）：
#   onebot-token   OneBot 的 access token（一行；和 OneBot 那边 HTTP、WS 两个服务配的一样）
#   model.env      模型的 key（compose 交给 DSH 容器；这一步只核它在、有 FISH_MODEL_KEY_ENV 那一行）
# 退出码：0 好了；2 拒了（什么都没动）；3 等不到她空闲（什么都没动）；其它 = 安装容器的退出码（看记录目录）；
#         6 配置放好了但 DSH 起来以后不健康（看 docker logs）。
set -euo pipefail
. "$(dirname "$0")/lib.sh"
need_root
load_env
common_env
check_image
check_home_tree
SECRETS="$FISH_DATA/secrets"
[ -d "$SECRETS" ] && [ ! -L "$SECRETS" ] || die "没有 $SECRETS（见 README：建 secrets/onebot-token 和 secrets/model.env）"
for f in onebot-token model.env; do
  [ -f "$SECRETS/$f" ] && [ ! -L "$SECRETS/$f" ] || die "没有 $SECRETS/$f"
  case "$(stat -c '%a' "$SECRETS/$f")" in 600|400) ;; *) die "$SECRETS/$f 的权限要 600";; esac
done
KEY_ENV="$(env_req FISH_MODEL_KEY_ENV)"
grep -Eq "^${KEY_ENV}=.+" "$SECRETS/model.env" || die "$SECRETS/model.env 里没有 ${KEY_ENV}=…"
[ -f "$PKGS_DIR/manifest.json" ] || die "没有 $PKGS_DIR/manifest.json（先跑 bin/fetch-pkgs.sh）"
(cd "$PKGS_DIR" && sha256sum -c --strict --quiet SHA256SUMS) || die "$PKGS_DIR 的 sha256 对不上"

RUNNING=0
if ctr_running "$DSH_CTR"; then
  [ "${RESTART:-}" = 1 ] || die "$DSH_CTR 在跑（要它停着；或者加 RESTART=1：等她空闲、停、放、起）"
  RUNNING=1
fi

# 一个一个传 .env 里的值（不整份传：.env 里还有和她无关的东西）
KEYS=(FISH_OWNER_QQ FISH_BOT_QQ FISH_OWNER_NAME FISH_COMPANION_NAME FISH_GROUPS FISH_DM_POLICY FISH_DM_ALLOW FISH_ALLOW_ALL_USERS
  FISH_EGRESS_IP FISH_ONEBOT_WS_PORT FISH_MODEL_PROVIDER FISH_MODEL FISH_MODEL_KEY_ENV FISH_REASONING_EFFORT
  FISH_MAX_REQUEST_IMAGES FISH_CONTEXT_LIMIT FISH_PERMISSION_PRESET FISH_GATE_MODE)
oneoff_args
EARGS=()
for k in "${KEYS[@]}"; do EARGS+=(-e "$k=$(env_get "$k")"); done

new_records config
if [ "$RUNNING" = 1 ]; then
  set +e; wait_idle; w=$?; set -e
  [ "$w" = 0 ] || { log "她一直在忙，这次什么都没动"; exit 3; }
  stop_dsh
fi

exec 3<> "$REC/install.log"
log "放配置（记录 $REC）"
set +e
FISH_ONEBOT_TOKEN="$(head -n 1 "$SECRETS/onebot-token" | tr -d '\r\n')" \
docker run "${ONEOFF[@]}" --network none "${EARGS[@]}" -e FISH_ONEBOT_TOKEN \
  -v "$HOME_DIR":/var/lib/fish -v "$DEPLOY_DIR/config":/opt/fish-cfg:ro -v "$PKGS_DIR":/opt/fish-pkgs:ro -v "$REC":/records \
  -w /var/lib/fish/workspace --entrypoint node "$FISH_IMAGE" /opt/fish/bin/fish-install-config.mjs >&3 2>&3
rc=$?
set -e
echo "EXIT=$rc" >&3
tail -n 20 "/proc/$$/fd/3"
exec 3>&-
if [ "$rc" != 0 ]; then
  log "放配置失败（EXIT=$rc），看 $REC/install.log"
  [ "$RUNNING" = 1 ] && { log "按原样把 DSH 起回来"; start_dsh || true; }
  exit "$rc"
fi
if [ "$RUNNING" = 1 ]; then
  start_dsh || exit 6
fi
log "好了。记录：$REC"
