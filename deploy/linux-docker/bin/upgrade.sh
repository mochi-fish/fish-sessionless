#!/bin/bash
# upgrade.sh —— 换插件版本（照 pkgs/pins.txt 和仓库 packages/ 现在的样子），或者退回上一次换之前。
#   改 pkgs/pins.txt（或拉了新的仓库）→ sudo bin/fetch-pkgs.sh → 再：
#   sudo MODE=check bin/upgrade.sh      只列出要换什么（不停她、什么都不动）
#   sudo MODE=apply bin/upgrade.sh      等她空闲 → 停 → 备份 profile 和本地插件 → 换 → 核 → 起 → 等健康；
#                                        换的那一步不对就自动装回备份、起回来（DSH 原来停着的话换完不起）
#   sudo MODE=rollback bin/upgrade.sh   装回最近一次 apply 的备份（BACKUP=<备份目录> 指定别的）
# 备份在 $FISH_DATA/backups/upgrade-<时间>/profile.tgz：profile 整个目录（含 node_modules）+ 证据账插件和核心 + 桥文件。
# 不碰：cordis.patch.yml 的内容（在 profile 里，退回时跟着退）、她的会话、dsh-fish 的数据、证据账的根。
# 换 DSH 本体不走这里：改 .env 的 FISH_DSH_VERSION 和 FISH_IMAGE → bin/build-image.sh → docker compose up -d（见 README）。
# 退出码：0 好了；2 拒了（什么都没动）；3 等不到她空闲（什么都没动）；4 换失败、已经装回备份并起回来；
#         5 换失败、装回也失败（DSH 停着，手工看记录目录）；6 起来以后不健康（没自动退，看 docker logs 再定）。
set -euo pipefail
. "$(dirname "$0")/lib.sh"
need_root
load_env
common_env
check_image
check_home_tree
MODE="${MODE:-}"
case "$MODE" in check|apply|rollback) ;; *) die "要 MODE=check|apply|rollback" ;; esac
BK_ROOT="$FISH_DATA/backups"
oneoff_args
P_REL=".dsh/profiles/$FISH_DSH_PROFILE"

pkgs_ok() {
  [ -f "$PKGS_DIR/manifest.json" ] || die "没有 $PKGS_DIR/manifest.json（先跑 bin/fetch-pkgs.sh）"
  (cd "$PKGS_DIR" && sha256sum -c --strict --quiet SHA256SUMS) || die "$PKGS_DIR 的 sha256 对不上"
}

# 备份 / 装回都在一次性容器里，以她的 uid 做（root 不碰她的文件）
backup_to() { # backup_to <目录>
  install -d -o "$FISH_UID" -g "$FISH_GID" -m 0700 "$1"
  docker run "${ONEOFF[@]}" --network none -v "$HOME_DIR":/var/lib/fish:ro -v "$1":/backup --entrypoint bash "$FISH_IMAGE" -c '
    set -euo pipefail
    cd /var/lib/fish
    items=("$1" .dsh/local-plugins/fish-ledger .dsh/local-plugins/fish-ledger-core)
    [ -e .dsh/local-plugins/local-bridge.mjs ] && items+=(.dsh/local-plugins/local-bridge.mjs)
    tar -czf /backup/profile.tgz "${items[@]}"
    printf "%s\n" "${items[@]}" > /backup/items.txt
    sha256sum /backup/profile.tgz > /backup/profile.tgz.sha256' _ "$P_REL"
}
restore_from() { # restore_from <目录>
  docker run "${ONEOFF[@]}" --network none -v "$HOME_DIR":/var/lib/fish -v "$1":/backup:ro --entrypoint bash "$FISH_IMAGE" -c '
    set -euo pipefail
    sha256sum -c --quiet /backup/profile.tgz.sha256
    cd /var/lib/fish
    mapfile -t items < /backup/items.txt
    for i in "${items[@]}"; do
      case "$i" in .dsh/profiles/*|.dsh/local-plugins/fish-ledger|.dsh/local-plugins/fish-ledger-core|.dsh/local-plugins/local-bridge.mjs) ;; *) echo "bad item $i"; exit 2;; esac
      [ ! -L "$i" ] || { echo "$i is a symlink"; exit 2; }
      rm -rf -- "$i"
    done
    tar -xzf /backup/profile.tgz --no-same-owner'
}

if [ "$MODE" = check ]; then
  pkgs_ok
  docker run "${ONEOFF[@]}" --network none -e FISH_DRY=1 -v "$HOME_DIR":/var/lib/fish:ro -v "$PKGS_DIR":/opt/fish-pkgs:ro \
    --entrypoint /opt/fish/bin/fish-upgrade-plugins.sh "$FISH_IMAGE"
  exit $?
fi

if [ "$MODE" = rollback ]; then
  BK="${BACKUP:-$(find "$BK_ROOT" -maxdepth 1 -type d -name 'upgrade-*' 2>/dev/null | LC_ALL=C sort | tail -n 1)}"
  [ -n "$BK" ] && [ -f "$BK/profile.tgz" ] && [ -f "$BK/items.txt" ] || die "找不到备份（BACKUP=<目录>）"
  log "装回 $BK"
  if ctr_running "$DSH_CTR"; then
    set +e; wait_idle; w=$?; set -e
    [ "$w" = 0 ] || exit 3
    stop_dsh
  fi
  restore_from "$BK" || die "装回失败（DSH 停着，看 $BK）" 5
  start_dsh || die "装回了，但起来以后不健康（看 docker logs $DSH_CTR）" 6
  log "退回好了"
  exit 0
fi

# ---- apply ----
pkgs_ok
new_records upgrade
exec 3<> "$REC/upgrade.log"
log "要换的："
docker run "${ONEOFF[@]}" --network none -e FISH_DRY=1 -v "$HOME_DIR":/var/lib/fish:ro -v "$PKGS_DIR":/opt/fish-pkgs:ro \
  --entrypoint /opt/fish/bin/fish-upgrade-plugins.sh "$FISH_IMAGE" | tee -a "/proc/$$/fd/3"
WAS_RUNNING=0
if ctr_running "$DSH_CTR"; then
  WAS_RUNNING=1
  set +e; wait_idle; w=$?; set -e
  [ "$w" = 0 ] || { log "她一直在忙，这次什么都没动"; exit 3; }
  stop_dsh
fi
BK="$BK_ROOT/upgrade-$STAMP"
install -d -m 0755 "$BK_ROOT"
log "备份到 $BK"
if ! backup_to "$BK"; then
  if [ "$WAS_RUNNING" = 1 ]; then start_dsh || true; fi
  die "备份失败，什么都没换"
fi

log "换（记录 $REC）"
set +e
docker run "${ONEOFF[@]}" --network bridge -e FISH_INIT_RECORDS=/records \
  -v "$HOME_DIR":/var/lib/fish -v "$PKGS_DIR":/opt/fish-pkgs:ro -v "$REC":/records \
  -w /var/lib/fish/workspace --entrypoint /opt/fish/bin/fish-upgrade-plugins.sh "$FISH_IMAGE" >&3 2>&3
rc=$?
set -e
echo "EXIT=$rc" >&3
tail -n 20 "/proc/$$/fd/3"
if [ "$rc" != 0 ]; then
  log "换失败（EXIT=$rc），装回备份"
  if restore_from "$BK" >&3 2>&3; then
    if [ "$WAS_RUNNING" = 1 ]; then start_dsh || true; fi
    exit 4
  fi
  die "装回也失败了：DSH 停着，看 $REC 和 $BK" 5
fi
if [ "$WAS_RUNNING" = 0 ]; then
  exec 3>&-
  log "换好了（DSH 原来就停着，没起它）。记录：$REC 备份：$BK"
  exit 0
fi
if ! start_dsh; then
  log "换完起来以后不健康：没自动退（可能只是起得慢）。看 docker logs $DSH_CTR；要退：sudo MODE=rollback bin/upgrade.sh"
  exit 6
fi
exec 3>&-
log "好了。记录：$REC 备份：$BK"
