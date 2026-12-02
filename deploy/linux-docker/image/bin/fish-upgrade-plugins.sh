#!/bin/bash
# fish-upgrade-plugins.sh —— 只在一次性容器里跑（宿主上由 bin/upgrade.sh 起，带网，用她的 uid；DSH 必须停着）。
#   1. 核 /opt/fish-pkgs 的 sha256；
#   2. manifest.json 里每个插件（证据账插件、桥也在里面）：装着的版本和 manifest 不一样才 dsh plugin add 新 tgz（顺序照 manifest）；
#   3. fish-init-verify.mjs 核一遍（和 init 同一个核法，连插件钉的 @mochi-fish/ 依赖的版本），写进 /records/verify.json。
# FISH_DRY=1：只列出要换什么，什么都不动（DSH 不用停）。
# 不碰 cordis.patch.yml、她的数据、证据账的根。只装 manifest 里点了名的东西。
set -euo pipefail
umask 077

PROFILE="${FISH_DSH_PROFILE:-fish}"
PKGS=/opt/fish-pkgs
REC="${FISH_INIT_RECORDS:-/records}"
P="$HOME/.dsh/profiles/$PROFILE"
DRY="${FISH_DRY:-}"

log() { printf '[fish-upgrade %s] %s\n' "$(date '+%Y-%m-%dT%H:%M:%S%z')" "$*"; }
die() { log "停：$*"; exit 2; }

[ "$(id -u)" = "${FISH_UID:-1500}" ] || die "不是 uid ${FISH_UID:-1500}"
[ "$HOME" = /var/lib/fish ] || die "HOME 不是 /var/lib/fish"
[ -z "${DSH_HOME:-}" ] || die "DSH_HOME 必须不设"
if [ "$DRY" != 1 ]; then [ -d "$REC" ] && [ -w "$REC" ] || die "记录目录 $REC 不可写"; fi
[ -f "$P/package.json" ] || die "profile $PROFILE 不在"
[ -f "$PKGS/manifest.json" ] && [ -f "$PKGS/SHA256SUMS" ] || die "$PKGS 里没有 manifest.json / SHA256SUMS"
for d in "$HOME/.dsh" "$HOME/.dsh/profiles" "$P"; do [ ! -L "$d" ] || die "$d 是符号链接"; done

export DSH_TELEMETRY_MODE=DISABLED
export NPM_CONFIG_UPDATE_NOTIFIER=false

(cd "$PKGS" && sha256sum -c --strict --quiet SHA256SUMS) || die "包的 sha256 对不上"

# 要换的插件：name<TAB>tgz<TAB>装着的版本<TAB>要的版本
node -e '
  const m = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
  if (m.schema !== 2 || !Array.isArray(m.plugins)) process.exit(3);
  if (!m.plugins.some((p) => p && p.name === "@mochi-fish/fish-ledger")) process.exit(4);
  if (!m.plugins.some((p) => p && p.name === "@mochi-fish/trillion-context")) process.exit(5);' "$PKGS/manifest.json" \
  || die "manifest 不是 schema 2（重跑 bin/fetch-pkgs.sh），或者没钉 @mochi-fish/fish-ledger（门靠它）、@mochi-fish/trillion-context（水位线和规则包靠它）"
mapfile -t ADDS < <(node -e '
  const fs = require("fs"), path = require("path");
  const m = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  const out = [];
  for (const p of m.plugins) {
    if (!/^[a-z0-9@/._-]+$/.test(p.name) || !/^[A-Za-z0-9._-]+\.tgz$/.test(p.tgz)) process.exit(3);
    let have = null;
    try { have = JSON.parse(fs.readFileSync(path.join(process.argv[2], "node_modules", ...p.name.split("/"), "package.json"), "utf8")).version } catch {}
    if (have !== p.version) out.push(p.name + "\t" + p.tgz + "\t" + (have ?? "none") + "\t" + p.version);
  }
  if (out.length) console.log(out.join("\n"));' "$PKGS/manifest.json" "$P")

TAB="$(printf '\t')"
if [ "$DRY" = 1 ]; then
  for line in "${ADDS[@]}"; do
    IFS="$TAB" read -r name tgz have wantv <<< "$line"
    log "要换：$name $have → $wantv"
  done
  if [ "${#ADDS[@]}" -eq 0 ]; then log "都和 manifest 一样，没有要换的"; fi
  exit 0
fi

cp "$P/package.json" "$REC/package.before.json"
if [ -f "$P/pnpm-lock.yaml" ]; then cp "$P/pnpm-lock.yaml" "$REC/pnpm-lock.before.yaml"; fi
cd "$HOME/workspace"
if [ "${#ADDS[@]}" -eq 0 ]; then
  log "插件版本都和 manifest 一样，不装"
else
  for line in "${ADDS[@]}"; do
    IFS="$TAB" read -r name tgz have wantv <<< "$line"
    safe="${name//[@\/]/_}"
    log "换 $name：$have → $wantv"
    if ! dsh plugin --profile "$PROFILE" add "$PKGS/$tgz" --config.package-import-method=copy > "$REC/add-$safe.log" 2>&1; then
      tail -n 40 "$REC/add-$safe.log"; die "装 $name 失败"
    fi
  done
fi

cp "$P/package.json" "$REC/package.after.json"
if [ -f "$P/pnpm-lock.yaml" ]; then cp "$P/pnpm-lock.yaml" "$REC/pnpm-lock.after.yaml"; fi
log "核装上的东西"
node /opt/fish/bin/fish-init-verify.mjs --home "$HOME" --profile "$PROFILE" --pkgs "$PKGS" --out "$REC/verify.json" || die "核对没过（看 $REC/verify.json）"
log "完成"
