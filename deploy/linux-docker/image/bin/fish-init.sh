#!/bin/bash
# fish-init.sh —— 只在一次性的 init 容器里跑（宿主上由 bin/init-home.sh 起，带网，用她的 uid）。
#   1. 建 profile：dsh --profile $FISH_DSH_PROFILE --from-default-profile web --dump-default-config
#      （--dump-* 不起宿主，只把 web 模板拷成新 profile 再打出配置树；profile 已经有了就拒，因为这个参数会整份删掉重建）
#   2. 按 /opt/fish-pkgs/manifest.json 的顺序 dsh plugin --profile … add <tgz> --config.package-import-method=copy
#      （证据账插件 @mochi-fish/fish-ledger 必须在里面：它带 bundle，装上就挂进 profile；它和桥的依赖从 npm 现装）
#   3. fish-init-verify.mjs 核：装上的和 tgz 逐字节一致、版本、依赖的版本、profile 文件和锁文件的 sha256，写进 /records
# 不碰 cordis.patch.yml 的内容（只记它的 sha256）；不起 DSH；不连 QQ、不连模型。
set -euo pipefail
umask 077

PROFILE="${FISH_DSH_PROFILE:-fish}"
PKGS=/opt/fish-pkgs
REC="${FISH_INIT_RECORDS:-/records}"
P="$HOME/.dsh/profiles/$PROFILE"

log() { printf '[fish-init %s] %s\n' "$(date '+%Y-%m-%dT%H:%M:%S%z')" "$*"; }
die() { log "停：$*"; exit 2; }

[ "$(id -u)" = "${FISH_UID:-1500}" ] || die "不是 uid ${FISH_UID:-1500}"
[ "$HOME" = /var/lib/fish ] || die "HOME 不是 /var/lib/fish"
[[ "$PROFILE" =~ ^[a-z][a-z0-9-]{0,31}$ ]] && [ "$PROFILE" != desktop ] || die "profile 名字不对：$PROFILE"
[ -z "${DSH_HOME:-}" ] || die "DSH_HOME 必须不设（证据账按 ~/.dsh 认根）"
[ -d "$REC" ] && [ -w "$REC" ] || die "记录目录 $REC 不可写"
[ -f "$PKGS/manifest.json" ] && [ -f "$PKGS/SHA256SUMS" ] || die "$PKGS 里没有 manifest.json / SHA256SUMS（先跑 bin/fetch-pkgs.sh）"
[ ! -e "$P" ] || die "profile 已经在了：$P（--from-default-profile 会整份删掉重建，这里绝不重跑）"
if compgen -G "$HOME/.dsh/profiles/.$PROFILE.staging-*" > /dev/null; then die "有上次没收拾的 staging 目录"; fi

export DSH_TELEMETRY_MODE=DISABLED
export NPM_CONFIG_UPDATE_NOTIFIER=false

log "核包的 sha256"
(cd "$PKGS" && sha256sum -c --strict SHA256SUMS) > "$REC/pkgs-check.txt" 2>&1 || { cat "$REC/pkgs-check.txt"; die "包的 sha256 对不上"; }

# 先读 manifest（建 profile 之前：读不了、没钉证据账插件就什么都不建）。plugins 的顺序就是 add 的顺序（bundles 列表跟着这个顺序）
mapfile -t ADDS < <(node -e '
  const m = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
  if (m.schema !== 2 || !Array.isArray(m.plugins)) process.exit(3);
  const out = [];
  for (const p of m.plugins) {
    if (!/^[a-z0-9@/._-]+$/.test(p.name) || !/^[A-Za-z0-9._-]+\.tgz$/.test(p.tgz)) process.exit(3);
    out.push(p.name + "\t" + p.tgz);
  }
  if (out.length) console.log(out.join("\n"));' "$PKGS/manifest.json")
[ "${#ADDS[@]}" -gt 0 ] || die "manifest 读不了、不是 schema 2（重跑 bin/fetch-pkgs.sh），或者里面没有插件"
HAS_LEDGER=0
for line in "${ADDS[@]}"; do if [ "${line%%$'\t'*}" = @mochi-fish/fish-ledger ]; then HAS_LEDGER=1; fi; done
[ "$HAS_LEDGER" = 1 ] || die "manifest 里没有 @mochi-fish/fish-ledger（pkgs/pins.txt 里那一行还注释着？）：门靠它"
HAS_PROXY=0
for line in "${ADDS[@]}"; do if [ "${line%%$'\t'*}" = @mochi-fish/trillion-context ]; then HAS_PROXY=1; fi; done
[ "$HAS_PROXY" = 1 ] || die "manifest 里没有 @mochi-fish/trillion-context（pkgs/pins.txt 里那一行还注释着？）：水位线和规则包靠它"

dsh --version > "$REC/dsh-version.txt"
pnpm --version > "$REC/pnpm-version.txt"
node --version > "$REC/node-version.txt"

mkdir -p "$HOME/workspace"
cd "$HOME/workspace"

log "建 profile $PROFILE（web 模板，不起宿主）"
if ! dsh --profile "$PROFILE" --from-default-profile web --dump-default-config > "$REC/default-config.yml" 2> "$REC/create-profile.stderr.txt"; then
  cat "$REC/create-profile.stderr.txt"; die "建 profile 失败"
fi
[ -f "$P/package.json" ] || die "建完没有 $P/package.json"
cp "$P/package.json" "$REC/package.after-create.json"
(cd "$P" && sha256sum package.json cordis.patch.yml pnpm-workspace.yaml) > "$REC/profile-after-create.sha256"

for line in "${ADDS[@]}"; do
  name="${line%%$'\t'*}"; tgz="${line#*$'\t'}"
  safe="${name//[@\/]/_}"
  log "装 $name（$tgz）"
  if ! dsh plugin --profile "$PROFILE" add "$PKGS/$tgz" --config.package-import-method=copy > "$REC/add-$safe.log" 2>&1; then
    tail -n 40 "$REC/add-$safe.log"; die "装 $name 失败"
  fi
done

cp "$P/package.json" "$REC/package.after-install.json"
[ -f "$P/pnpm-lock.yaml" ] && cp "$P/pnpm-lock.yaml" "$REC/pnpm-lock.after-install.yaml"
cp "$P/pnpm-workspace.yaml" "$REC/pnpm-workspace.after-install.yaml"
[ -f "$P/compatibility.json" ] && cp "$P/compatibility.json" "$REC/compatibility.after-install.json"

log "核装上的东西"
if ! node /opt/fish/bin/fish-init-verify.mjs --home "$HOME" --profile "$PROFILE" --pkgs "$PKGS" --out "$REC/verify.json"; then
  die "核对没过（看 $REC/verify.json）"
fi
log "完成"
