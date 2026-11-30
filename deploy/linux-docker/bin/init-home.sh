#!/bin/bash
# init-home.sh —— 第一次：给她建家目录、建 DSH profile、装插件（在一次性的 init 容器里，以她的 uid）。
#   sudo bin/init-home.sh
#   sudo WANT_LOCK_SHA=<之前一次的 pnpm-lock.yaml sha256> bin/init-home.sh   （要和以前装出来的依赖一模一样时）
# init 容器：接 docker 默认的 bridge 网（装依赖要上 npm），用她的 uid，不带任何能力；
#   挂 $FISH_DATA/home → /var/lib/fish、$FISH_DATA/pkgs → /opt/fish-pkgs（只读）、记录目录 → /records。
#   不连 QQ、不连模型、不起 DSH（容器里跑的是 /opt/fish/bin/fish-init.sh）。
# 拒的情况：她的 DSH 容器在跑；profile 已经在了；家目录或里面几层是符号链接；家目录已经在但属主不对；
#   镜像 ID 和 records/image.id 不一样；pkgs 的 sha256 对不上。
# root 不顺着她能改的路径写东西：先做完所有检查再动；家目录已经在就不 chown / chmod 它，里面的东西一样不碰；
#   日志在容器起来之前用一个文件描述符打开，之后 root 只经这个描述符读写。
# 退出码：0 好了；2 拒了（什么都没动）；其它 = init 容器的退出码（看记录目录）；5 锁文件和 WANT_LOCK_SHA 不一样。
set -euo pipefail
. "$(dirname "$0")/lib.sh"
need_root
load_env
common_env
check_image
ctr_running "$DSH_CTR" && die "$DSH_CTR 在跑"
[ -f "$PKGS_DIR/manifest.json" ] || die "没有 $PKGS_DIR/manifest.json（先跑 bin/fetch-pkgs.sh）"
(cd "$PKGS_DIR" && sha256sum -c --strict --quiet SHA256SUMS) || die "$PKGS_DIR 的 sha256 对不上"

# ---- 家目录：先查，查完才建 ----
install -d -m 0755 "$FISH_DATA"
[ ! -L "$HOME_DIR" ] || die "$HOME_DIR 是符号链接"
if [ -e "$HOME_DIR" ]; then
  [ -d "$HOME_DIR" ] || die "$HOME_DIR 不是目录"
  [ "$(stat -c '%u:%g' "$HOME_DIR")" = "$FISH_UID:$FISH_GID" ] || die "$HOME_DIR 的属主不是 $FISH_UID:$FISH_GID（已经在的家目录这里不改属主）"
  for x in workspace .dsh .dsh/profiles .dsh/local-plugins; do [ ! -L "$HOME_DIR/$x" ] || die "$HOME_DIR/$x 是符号链接"; done
  [ ! -e "$HOME_DIR/.dsh/profiles/$FISH_DSH_PROFILE" ] || die "profile $FISH_DSH_PROFILE 已经在了（不重建；要从头来就整个删掉 $HOME_DIR）"
  for d in fish-ledger fish-ledger-core; do [ ! -e "$HOME_DIR/.dsh/local-plugins/$d" ] || die "$HOME_DIR/.dsh/local-plugins/$d 已经在了"; done
  [ -e "$HOME_DIR/workspace" ] || die "$HOME_DIR/workspace 没有（已经在的家目录里 root 不建东西：删掉整个 home 重来，或者以 uid $FISH_UID 手工建好）"
else
  install -d -o "$FISH_UID" -g "$FISH_GID" -m 0700 "$HOME_DIR"
  install -d -o "$FISH_UID" -g "$FISH_GID" -m 0700 "$HOME_DIR/workspace"
fi

new_records init
NAME="$FISH_NAME-init-$STAMP"
exec 3<> "$REC/init.log"
log "建 profile $FISH_DSH_PROFILE、装插件（容器 $NAME，记录 $REC）"
oneoff_args
set +e
docker run "${ONEOFF[@]}" --name "$NAME" --network bridge \
  -e FISH_INIT_RECORDS=/records \
  -v "$HOME_DIR":/var/lib/fish -v "$PKGS_DIR":/opt/fish-pkgs:ro -v "$REC":/records \
  -w /var/lib/fish/workspace --entrypoint /opt/fish/bin/fish-init.sh "$FISH_IMAGE" >&3 2>&3
rc=$?
set -e
echo "EXIT=$rc" >&3
# 装依赖是现从 npm 解析的，晚些时候再跑可能解析出别的版本。给了 WANT_LOCK_SHA 就核：不一样退 5（profile 留着，看 verify.json 再定）。
# sha 在一次性容器里算（root 不按路径打开她能改的文件）。
if [ "$rc" = 0 ]; then
  LOCK_SHA="$(docker run "${ONEOFF[@]}" --network none -v "$HOME_DIR":/var/lib/fish:ro --entrypoint sha256sum "$FISH_IMAGE" \
    "/var/lib/fish/.dsh/profiles/$FISH_DSH_PROFILE/pnpm-lock.yaml" | awk '{print $1}')" || LOCK_SHA=""
  echo "pnpm-lock.yaml sha256=${LOCK_SHA:-（没算出来）}" >&3
  if [ -n "${WANT_LOCK_SHA:-}" ] && [ "$LOCK_SHA" != "$WANT_LOCK_SHA" ]; then
    echo "锁文件和 WANT_LOCK_SHA 不一样（$LOCK_SHA != $WANT_LOCK_SHA）" >&3
    rc=5
  fi
fi
tail -n 30 "/proc/$$/fd/3"
exec 3>&-
log "EXIT=$rc 记录：$REC"
[ "$rc" = 0 ] && log "下一步：sudo bin/install-config.sh"
exit "$rc"
