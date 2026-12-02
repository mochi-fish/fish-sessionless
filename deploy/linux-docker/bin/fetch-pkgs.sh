#!/bin/bash
# fetch-pkgs.sh —— 备好 $FISH_DATA/pkgs/（init、升级、装配置都只从这里拿东西）。
#   1. 照 pkgs/pins.txt 下载插件包（只认 https），核 sha256，对不上整次不写；已经有、sha256 也对的不重下
#      （证据账插件、桥也是这样的插件包；没钉压缩代理 @mochi-fish/trillion-context、证据账插件 @mochi-fish/fish-ledger 就停）；
#   2. 从本仓库 packages/ 拷规则包的生成器（src/fish-pack-zh；install-config 用它现构建规则包，不装进 profile）；
#   3. 写 manifest.json（插件装的顺序、版本、sha256）和 SHA256SUMS（目录里每个文件）。
# 目录属主是 root、她只读（容器里以只读挂在 /opt/fish-pkgs）。旧版本的 tgz 不删（退回时 profile 里还指着它们）。
# 用法：sudo bin/fetch-pkgs.sh
set -euo pipefail
. "$(dirname "$0")/lib.sh"
need_root
load_env
common_env
command -v curl > /dev/null || die "要 curl"
command -v sha256sum > /dev/null || die "要 sha256sum"

PINS="$DEPLOY_DIR/pkgs/pins.txt"
REPO_PKGS="$(cd "$DEPLOY_DIR/../../packages" 2>/dev/null && pwd)" || die "找不到仓库的 packages/（要在仓库里跑）"
[ -f "$PINS" ] || die "没有 $PINS"
install -d -m 0755 "$FISH_DATA" "$PKGS_DIR"
[ "$(stat -c '%u' "$PKGS_DIR")" = 0 ] || die "$PKGS_DIR 的属主不是 root"

TMP="$(mktemp -d "$PKGS_DIR/.fetch-XXXXXX")"
trap 'rm -rf "$TMP"' EXIT

# ---- 1. 插件包 ----
PLUGINS_JSON=""
LEDGER_PKG=@mochi-fish/fish-ledger
HAS_LEDGER=0
PROXY_PKG=@mochi-fish/trillion-context
HAS_PROXY=0
n=0
while read -r kind name version url want file extra; do
  n=$((n + 1))
  [ -z "${kind:-}" ] && continue
  case "$kind" in \#*) continue;; esac
  [ -z "${extra:-}" ] || die "pins.txt 第 $n 行列数不对"
  [[ "$name" =~ ^(@[a-z0-9._-]+/)?[a-z0-9._-]+$ ]] || die "pins.txt 第 $n 行：包名不对"
  [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[A-Za-z0-9.]+)?$ ]] || die "pins.txt 第 $n 行：版本不对"
  [[ "$url" =~ ^https://[A-Za-z0-9./_@%+-]+$ ]] || die "pins.txt 第 $n 行：地址要 https"
  [[ "$want" =~ ^[0-9a-f]{64}$ ]] || die "pins.txt 第 $n 行：sha256 不对"
  case "$kind" in
    plugin) [[ "$file" =~ ^[A-Za-z0-9._-]+\.tgz$ ]] || die "pins.txt 第 $n 行：文件名要 .tgz"; dest="$PKGS_DIR/$file" ;;
    *) die "pins.txt 第 $n 行：kind 只认 plugin" ;;
  esac
  if [ -f "$dest" ] && [ "$(sha256sum < "$dest" | cut -d' ' -f1)" = "$want" ]; then
    log "已有 $name $version"
  else
    log "下载 $name $version"
    curl -fsSL --proto '=https' --tlsv1.2 --retry 3 --max-time 300 -o "$TMP/dl" "$url" || die "下载失败：$url"
    got="$(sha256sum < "$TMP/dl" | cut -d' ' -f1)"
    [ "$got" = "$want" ] || die "$name $version 的 sha256 对不上（下到的是 $got）"
    install -d -m 0755 "$(dirname "$dest")"
    install -m 0644 "$TMP/dl" "$dest"
    rm -f "$TMP/dl"
  fi
  if [ "$name" = "$LEDGER_PKG" ]; then HAS_LEDGER=1; fi
  if [ "$name" = "$PROXY_PKG" ]; then HAS_PROXY=1; fi
  [ -n "$PLUGINS_JSON" ] && PLUGINS_JSON="$PLUGINS_JSON,"
  PLUGINS_JSON="$PLUGINS_JSON
    {\"name\": \"$name\", \"version\": \"$version\", \"tgz\": \"$file\", \"sha256\": \"$want\", \"url\": \"$url\"}"
done < "$PINS"
[ -n "$PLUGINS_JSON" ] || die "pins.txt 里没有插件"
[ "$HAS_LEDGER" = 1 ] || die "pins.txt 里没钉 $LEDGER_PKG（npm 上发之前那一行注释着）：门靠它，没有它这套配方不起"
[ "$HAS_PROXY" = 1 ] || die "pins.txt 里没钉 $PROXY_PKG（npm 上发之前那一行注释着）：水位线和规则包靠它，没有它这套配方不起"

# ---- 2. 仓库里的规则包生成器 ----
copy_set() { # copy_set <目标目录（pkgs 下）> <源目录> <文件…>
  local dst="$1" src="$2" f
  shift 2
  rm -rf "$TMP/stage"
  mkdir -p "$TMP/stage"
  for f in "$@"; do
    [ -e "$src/$f" ] || die "仓库里没有 $src/$f"
    mkdir -p "$TMP/stage/$(dirname "$f")"
    cp -r "$src/$f" "$TMP/stage/$f"
  done
  chmod -R u=rwX,go=rX "$TMP/stage"
  rm -rf "$PKGS_DIR/$dst.new"
  mkdir -p "$(dirname "$PKGS_DIR/$dst")"
  mv "$TMP/stage" "$PKGS_DIR/$dst.new"
  rm -rf "${PKGS_DIR:?}/${dst:?}"
  mv "$PKGS_DIR/$dst.new" "$PKGS_DIR/$dst"
}
copy_set src/fish-pack-zh "$REPO_PKGS/fish-pack-zh" build.mjs package.json LICENSE THIRD-PARTY-NOTICES.md texts

# ---- 3. manifest.json + SHA256SUMS ----
# schema 2：只有 plugins（schema 1 另有从仓库拷的 localPlugins，现在不用了）
printf '{\n  "schema": 2,\n  "at": "%s",\n  "plugins": [%s\n  ]\n}\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$PLUGINS_JSON" > "$TMP/manifest.json"
install -m 0644 "$TMP/manifest.json" "$PKGS_DIR/manifest.json"
(cd "$PKGS_DIR" && find . -path ./.fetch-\* -prune -o -type f ! -name SHA256SUMS -printf '%P\n' | LC_ALL=C sort | while IFS= read -r f; do sha256sum -- "$f"; done) > "$TMP/SHA256SUMS"
install -m 0644 "$TMP/SHA256SUMS" "$PKGS_DIR/SHA256SUMS"
(cd "$PKGS_DIR" && sha256sum -c --strict --quiet SHA256SUMS) || die "SHA256SUMS 自己都核不过"
log "好了：$PKGS_DIR（manifest.json sha256 $(sha256sum < "$PKGS_DIR/manifest.json" | cut -d' ' -f1)）"
