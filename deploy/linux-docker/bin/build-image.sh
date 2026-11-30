#!/bin/bash
# build-image.sh —— 构建大肥鱼的镜像（FISH_IMAGE）。上下文是本仓库的 deploy/linux-docker/image/。
#   已经有这个 tag 就拒，除非 REBUILD=1（旧镜像没有容器在用时按 ID 删掉，不 prune）。
#   记录写进 $FISH_DATA/records/build-<时间>/：上下文 sha256、构建日志、镜像 ID、镜像里 /opt/fish/build/ 的构建记录；
#   $FISH_DATA/records/image.id 记当前镜像 ID（别的脚本拿它核）。
# 用法：sudo bin/build-image.sh        换 DSH 版本：改 .env 的 FISH_DSH_VERSION 和 FISH_IMAGE 的 tag，再跑一次
#       sudo ADOPT=1 bin/build-image.sh   FISH_IMAGE 改回以前构建过的 tag 以后：不构建，只把它记成当前镜像（退回用）
set -euo pipefail
. "$(dirname "$0")/lib.sh"
need_root
load_env
common_env
DSH_VERSION="$(env_req FISH_DSH_VERSION)"
PNPM_VERSION="$(env_req FISH_PNPM_VERSION)"
[[ "$DSH_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[A-Za-z0-9.]+)?$ ]] || die "FISH_DSH_VERSION 写法不对"
[[ "$PNPM_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "FISH_PNPM_VERSION 写法不对"
CTX="$DEPLOY_DIR/image"
[ -f "$CTX/Dockerfile" ] || die "没有 $CTX/Dockerfile"

OLD_ID=""
if docker image inspect "$FISH_IMAGE" > /dev/null 2>&1; then
  if [ "${ADOPT:-}" = 1 ]; then
    # 退回到以前构建过、还留着的镜像：不构建，只把它记成当前镜像（别的脚本拿 records/image.id 核）
    install -d -m 0755 "$FISH_DATA" "$REC_ROOT"
    REC="$REC_ROOT/adopt-$(date +%Y%m%d-%H%M%S)"
    mkdir "$REC"
    docker image inspect -f '{{.Id}} {{.Size}} {{.Created}} {{json .Config.User}} {{json .Config.Entrypoint}}' "$FISH_IMAGE" > "$REC/image.txt"
    docker image inspect -f '{{.Id}}' "$FISH_IMAGE" > "$REC_ROOT/image.id"
    log "没构建：把已有的 $FISH_IMAGE 记成当前镜像（$(cat "$REC_ROOT/image.id")）"
    exit 0
  fi
  [ "${REBUILD:-}" = 1 ] || die "$FISH_IMAGE 已经有了（要重建：REBUILD=1；退回到这个以前构建过的镜像：ADOPT=1）"
  OLD_ID="$(docker image inspect -f '{{.Id}}' "$FISH_IMAGE")"
fi
install -d -m 0755 "$FISH_DATA" "$REC_ROOT"
TS="$(date +%Y%m%d-%H%M%S)"
REC="$REC_ROOT/build-$TS"
mkdir "$REC"
(cd "$CTX" && sha256sum Dockerfile bin/*) > "$REC/context.sha256"
echo "build $FISH_IMAGE at $TS dsh=$DSH_VERSION pnpm=$PNPM_VERSION uid=$FISH_UID gid=$FISH_GID old=${OLD_ID:-none}" > "$REC/build.log"
log "构建 $FISH_IMAGE（日志 $REC/build.log）"
set +e
docker build --progress=plain \
  --build-arg DSH_VERSION="$DSH_VERSION" --build-arg PNPM_VERSION="$PNPM_VERSION" \
  --build-arg FISH_UID="$FISH_UID" --build-arg FISH_GID="$FISH_GID" \
  -t "$FISH_IMAGE" "$CTX" >> "$REC/build.log" 2>&1
rc=$?
set -e
echo "EXIT=$rc" >> "$REC/build.log"
[ "$rc" = 0 ] || { tail -n 60 "$REC/build.log"; die "docker build 退 $rc"; }

NEW_ID="$(docker image inspect -f '{{.Id}}' "$FISH_IMAGE")"
docker image inspect -f '{{.Id}} {{.Size}} {{.Created}} {{json .Config.User}} {{json .Config.Entrypoint}}' "$FISH_IMAGE" > "$REC/image.txt"
mkdir "$REC/image-build"
docker run --rm --network none --entrypoint tar "$FISH_IMAGE" -C /opt/fish/build -cf - . | tar -xf - -C "$REC/image-build"
echo "$NEW_ID" > "$REC_ROOT/image.id"
if [ -n "$OLD_ID" ] && [ "$OLD_ID" != "$NEW_ID" ]; then
  if [ -z "$(docker ps -aq --filter "ancestor=$OLD_ID" 2>/dev/null)" ]; then
    docker rmi "$OLD_ID" > /dev/null && echo "removed old $OLD_ID" >> "$REC/build.log"
  else
    log "旧镜像 $OLD_ID 还有容器在用，留着（容器重建以后自己 docker rmi）"
  fi
fi
log "好了：$FISH_IMAGE $NEW_ID"
log "记录：$REC"
