#!/bin/bash
# fetch-pkgs.sh —— 备好 $FISH_DATA/pkgs/（init、升级、装配置都只从这里拿东西）。
#   1. 照 pkgs/pins.txt 下载插件包（只认 https），核 sha256，对不上整次不写；已经有、sha256 也对的不重下；
#   2. 从本仓库 packages/ 拷证据账插件和核心（local-plugins/fish-ledger、local-plugins/fish-ledger-core）、
#      规则包和身份配置的源码（src/fish-pack-zh、src/config）；
#   3. 写 manifest.json（插件装的顺序、版本、sha256；本地插件每个文件的 sha256）和 SHA256SUMS（目录里每个文件）。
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
BRIDGE=""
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
    bridge) [ "$file" = local-bridge.mjs ] || die "pins.txt 第 $n 行：桥的文件名要 local-bridge.mjs"; dest="$PKGS_DIR/bridge/$file" ;;
    *) die "pins.txt 第 $n 行：kind 只认 plugin、bridge" ;;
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
  if [ "$kind" = plugin ]; then
    [ -n "$PLUGINS_JSON" ] && PLUGINS_JSON="$PLUGINS_JSON,"
    PLUGINS_JSON="$PLUGINS_JSON
    {\"name\": \"$name\", \"version\": \"$version\", \"tgz\": \"$file\", \"sha256\": \"$want\", \"url\": \"$url\"}"
  else
    BRIDGE="{\"name\": \"$name\", \"version\": \"$version\", \"file\": \"bridge/$file\", \"sha256\": \"$want\"}"
  fi
done < "$PINS"
[ -n "$PLUGINS_JSON" ] || die "pins.txt 里没有插件"
if [ -z "$BRIDGE" ] && [ -e "$PKGS_DIR/bridge" ]; then
  log "pins.txt 里没有桥了：挪走旧的 pkgs/bridge/"
  mv "$PKGS_DIR/bridge" "$PKGS_DIR/bridge.old-$(date +%Y%m%d-%H%M%S)"
fi

# ---- 2. 仓库里的包 ----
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
copy_set local-plugins/fish-ledger "$REPO_PKGS/fish-ledger" index.mjs package.json LICENSE
# 核心不是插件：插件按 ../fish-ledger-core/ 找 ledger-core.mjs 和 audience.mjs（两个包都是 MIT，许可一样，带一份）
rm -rf "$TMP/core" && mkdir -p "$TMP/core"
cp "$REPO_PKGS/ledger-core/ledger-core.mjs" "$REPO_PKGS/audience/audience.mjs" "$REPO_PKGS/ledger-core/LICENSE" "$TMP/core/"
copy_set local-plugins/fish-ledger-core "$TMP/core" ledger-core.mjs audience.mjs LICENSE
copy_set src/fish-pack-zh "$REPO_PKGS/fish-pack-zh" build.mjs package.json LICENSE THIRD-PARTY-NOTICES.md texts
copy_set src/config "$REPO_PKGS/config" index.mjs package.json LICENSE

pkg_version() { sed -n 's/^[[:space:]]*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$1" | head -n 1; }
local_entry() { # local_entry <dir> [version]
  local dir="$1" v="${2:-}" f first=1 out
  out="{\"dir\": \"${dir##*/}\""
  [ -n "$v" ] && out="$out, \"version\": \"$v\""
  out="$out, \"files\": {"
  while IFS= read -r f; do
    [ "$first" = 1 ] || out="$out, "
    first=0
    out="$out\"$f\": \"$(sha256sum < "$PKGS_DIR/$dir/$f" | cut -d' ' -f1)\""
  done < <(cd "$PKGS_DIR/$dir" && find . -type f -printf '%P\n' | LC_ALL=C sort)
  printf '%s}}' "$out"
}
LEDGER_V="$(pkg_version "$PKGS_DIR/local-plugins/fish-ledger/package.json")"
[[ "$LEDGER_V" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "读不出 fish-ledger 的版本"

# ---- 3. manifest.json + SHA256SUMS ----
{
  printf '{\n  "schema": 1,\n  "at": "%s",\n  "plugins": [%s\n  ],\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$PLUGINS_JSON"
  printf '  "localPlugins": [\n    %s,\n    %s\n  ],\n' "$(local_entry local-plugins/fish-ledger "$LEDGER_V")" "$(local_entry local-plugins/fish-ledger-core)"
  printf '  "bridge": %s\n}\n' "${BRIDGE:-null}"
} > "$TMP/manifest.json"
install -m 0644 "$TMP/manifest.json" "$PKGS_DIR/manifest.json"
(cd "$PKGS_DIR" && find . -path ./.fetch-\* -prune -o -type f ! -name SHA256SUMS -printf '%P\n' | LC_ALL=C sort | while IFS= read -r f; do sha256sum -- "$f"; done) > "$TMP/SHA256SUMS"
install -m 0644 "$TMP/SHA256SUMS" "$PKGS_DIR/SHA256SUMS"
(cd "$PKGS_DIR" && sha256sum -c --strict --quiet SHA256SUMS) || die "SHA256SUMS 自己都核不过"
log "好了：$PKGS_DIR（manifest.json sha256 $(sha256sum < "$PKGS_DIR/manifest.json" | cut -d' ' -f1)）"
