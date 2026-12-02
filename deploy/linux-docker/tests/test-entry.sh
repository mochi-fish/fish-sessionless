#!/bin/bash
# test-entry.sh —— 测 image/bin/fish-entry.sh（容器入口）：拒起的几种情况、起的参数、收到 TERM 先停 dsh 再停压缩代理并等它真退出、
# 代理不理 TERM 时 KILL、dsh 自己退出时带着它的退出码退并把代理收掉；代理的命令行新旧两种都认（trillion-context 是 billion-context 的 fork）。dsh 和压缩代理都是假的（bash 脚本），不连网、不要 root。
# 只在 Linux 上跑：bash tests/test-entry.sh。打印 PASS / FAIL，最后一行 ENTRY <过>/<总> FAILED=<n>；有不过的退 1。
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
ENTRY="$HERE/../image/bin/fish-entry.sh"
[ "$(uname -s)" = Linux ] || { echo "SKIP test-entry（只在 Linux 上跑）"; exit 0; }
T="$(mktemp -d "${TMPDIR:-/tmp}/fish-entry-test-XXXXXX")"
trap 'pkill -KILL -f "$T/" 2>/dev/null; rm -rf "$T"' EXIT
N=0; BAD=0
ok() { N=$((N + 1)); if [ "$1" = 0 ]; then echo "PASS $2"; else BAD=$((BAD + 1)); echo "FAIL $2${3:+ — $3}"; fi; }

mkdir -p "$T/home/.dsh/profiles/fish" "$T/bin" "$T/lib/billion-context"
echo '{}' > "$T/home/.dsh/profiles/fish/package.json"
# 假压缩代理：命令行和真的一样带 /billion-context/、start、--port；PROXY_MODE=ignore 时不理 TERM
cat > "$T/lib/billion-context/proxy.sh" <<'EOF'
#!/bin/bash
if [ "${PROXY_MODE:-}" = ignore ]; then trap '' TERM; else trap 'exit 0' TERM; fi
echo $$ > "$PROXY_PIDFILE"
while :; do sleep 0.1; done
EOF
# 假 dsh：记下参数和两个环境变量，分离地起一个假代理；DSH_MODE=exit3 时 1 秒后自己退 3
cat > "$T/bin/fake-dsh" <<'EOF'
#!/bin/bash
printf '%s\n' "$@" > "$ARGS_FILE"
printf 'DSH_TELEMETRY_MODE=%s\nDSH_PERMISSION_MODE=%s\n' "$DSH_TELEMETRY_MODE" "$DSH_PERMISSION_MODE" >> "$ARGS_FILE"
setsid bash "$PROXY_SCRIPT" start --host 127.0.0.1 --port 18787 < /dev/null > /dev/null 2>&1 &
trap 'exit 0' TERM
if [ "${DSH_MODE:-}" = exit3 ]; then sleep 1; exit 3; fi
while :; do sleep 0.1; done
EOF
chmod +x "$T/bin/fake-dsh" "$T/lib/billion-context/proxy.sh"

run_env() { # 只在后台用：exec 换掉后台的子 shell，$! 就是入口脚本自己
  exec env -i PATH="$PATH" HOME="$T/home" FISH_UID="$(id -u)" FISH_DSH_PROFILE=fish FISH_DSH_HOST=127.0.0.1 FISH_DSH_PORT=3080 \
    FISH_DSH_BIN="$T/bin/fake-dsh" FISH_STOP_DSH_WAIT_S=2 FISH_STOP_PROXY_WAIT_S=2 FISH_REFUSE_SLEEP_S=0 \
    ARGS_FILE="$T/args" PROXY_SCRIPT="$T/lib/billion-context/proxy.sh" PROXY_PIDFILE="$T/proxy.pid" "$@"
}
gone() { [ ! -d "/proc/$1" ] || [ "$(sed -n 's/^State:[[:space:]]*\([A-Z]\).*/\1/p' "/proc/$1/status" 2>/dev/null)" = Z ]; }
wait_file() { local _; for _ in $(seq 1 50); do [ -s "$1" ] && return 0; sleep 0.1; done; return 1; }

# ---- 拒起 ----
refuse() { # refuse <说明> <env 覆盖…>
  local what="$1"; shift
  timeout 10 env -i PATH="$PATH" HOME="$T/home" FISH_UID="$(id -u)" FISH_DSH_PROFILE=fish FISH_DSH_HOST=127.0.0.1 FISH_REFUSE_SLEEP_S=0 \
    FISH_DSH_BIN="$T/bin/fake-dsh" ARGS_FILE="$T/args.refuse" PROXY_SCRIPT=/bin/true PROXY_PIDFILE="$T/x" "$@" bash "$ENTRY" > "$T/out.refuse" 2>&1
  local rc=$?
  ok "$([ "$rc" = 78 ] && [ ! -e "$T/args.refuse" ] && echo 0 || echo 1)" "拒起：$what（退 78、没起 dsh）" "退 $rc"
}
refuse "uid 不对" FISH_UID=4242
refuse "--host 是通配地址" FISH_DSH_HOST=0.0.0.0
refuse "没给 --host" FISH_DSH_HOST=
refuse "profile 叫 desktop" FISH_DSH_PROFILE=desktop
refuse "profile 没建" FISH_DSH_PROFILE=other
refuse "设了 DSH_HOME" DSH_HOME=/tmp
refuse "权限模式不认" DSH_PERMISSION_MODE=yolo
refuse "trusted host 带怪字" "FISH_DSH_TRUSTED_HOSTS=a.example,b c"

# ---- 正常起、收到 TERM 停 ----
rm -f "$T/args" "$T/proxy.pid"
run_env FISH_DSH_TRUSTED_HOSTS=a.example,b.example bash "$ENTRY" > "$T/out1" 2>&1 &
EP=$!
wait_file "$T/args" && wait_file "$T/proxy.pid"
ARGS="$(tr '\n' ' ' < "$T/args")"
ok "$([[ "$ARGS" == "--profile fish --no-open --host 127.0.0.1 --port 3080 --trusted-host a.example --trusted-host b.example "* ]] && echo 0 || echo 1)" "dsh 的参数" "$ARGS"
ok "$(grep -qx 'DSH_TELEMETRY_MODE=DISABLED' "$T/args" && grep -qx 'DSH_PERMISSION_MODE=danger-full-access' "$T/args" && echo 0 || echo 1)" "遥测关、缺省权限模式"
PP="$(cat "$T/proxy.pid")"
kill -TERM "$EP"; wait "$EP"; rc=$?
ok "$([ "$rc" = 0 ] && echo 0 || echo 1)" "收到 TERM 退 0" "退 $rc"
ok "$(gone "$PP" && echo 0 || echo 1)" "压缩代理被停了（进程真没了）"
REP="$(grep -a '^FISH-STOP-REPORT ' "$T/out1" | tail -n 1)"
ok "$([[ "$REP" == *'"reason":"signal-TERM"'* && "$REP" == *"\"pid\":$PP,\"exited\":true"* && "$REP" == *'"proxyKilled":false'* ]] && echo 0 || echo 1)" "停机报告：先停 dsh、代理收 TERM 就退" "${REP:0:200}"
ok "$([ -s "$T/home/.fish-entry/last-stop.json" ] && echo 0 || echo 1)" "停机报告也写进 ~/.fish-entry/last-stop.json"

# ---- 代理不理 TERM：过了等的时间 KILL ----
rm -f "$T/args" "$T/proxy.pid"
run_env PROXY_MODE=ignore bash "$ENTRY" > "$T/out2" 2>&1 &
EP=$!
wait_file "$T/proxy.pid"; sleep 0.3
PP="$(cat "$T/proxy.pid")"
t0=$(date +%s)
kill -TERM "$EP"; wait "$EP"; rc=$?
dt=$(( $(date +%s) - t0 ))
ok "$([ "$rc" = 0 ] && gone "$PP" && echo 0 || echo 1)" "代理不理 TERM：被 KILL 掉" "退 $rc"
ok "$(grep -a '^FISH-STOP-REPORT ' "$T/out2" | grep -q '"proxyKilled":true' && echo 0 || echo 1)" "停机报告记了 proxyKilled"
ok "$([ "$dt" -ge 2 ] && [ "$dt" -le 10 ] && echo 0 || echo 1)" "等够了才 KILL（FISH_STOP_PROXY_WAIT_S=2）" "${dt}s"

# ---- dsh 自己退：带它的退出码退，代理也收掉 ----
rm -f "$T/args" "$T/proxy.pid"
run_env DSH_MODE=exit3 bash "$ENTRY" > "$T/out3" 2>&1 &
EP=$!
wait_file "$T/proxy.pid"
PP="$(cat "$T/proxy.pid")"
wait "$EP"; rc=$?
ok "$([ "$rc" = 3 ] && echo 0 || echo 1)" "dsh 自己退 3：入口也退 3" "退 $rc"
ok "$(gone "$PP" && echo 0 || echo 1)" "dsh 自己退：代理也被停了"
ok "$(grep -a '^FISH-STOP-REPORT ' "$T/out3" | grep -q '"reason":"dsh-exited","dshPid":[0-9]*,"dshExit":3' && echo 0 || echo 1)" "停机报告记了 dsh 的退出码"

# ---- 新名字的代理：包路径 /@mochi-fish/trillion-context/、bin 名 trillion-proxy 两种命令行都认 ----
mkdir -p "$T/lib/node_modules/@mochi-fish/trillion-context" "$T/lib/node_modules/.bin"
cp "$T/lib/billion-context/proxy.sh" "$T/lib/node_modules/@mochi-fish/trillion-context/proxy.sh"
cp "$T/lib/billion-context/proxy.sh" "$T/lib/node_modules/.bin/trillion-proxy"
chmod +x "$T/lib/node_modules/@mochi-fish/trillion-context/proxy.sh" "$T/lib/node_modules/.bin/trillion-proxy"
for PS in "$T/lib/node_modules/@mochi-fish/trillion-context/proxy.sh" "$T/lib/node_modules/.bin/trillion-proxy"; do
  rm -f "$T/args" "$T/proxy.pid"
  run_env PROXY_SCRIPT="$PS" bash "$ENTRY" > "$T/out4" 2>&1 &
  EP=$!
  wait_file "$T/proxy.pid"
  PP="$(cat "$T/proxy.pid")"
  kill -TERM "$EP"; wait "$EP"; rc=$?
  ok "$([ "$rc" = 0 ] && gone "$PP" && grep -a '^FISH-STOP-REPORT ' "$T/out4" | grep -q "\"pid\":$PP,\"exited\":true" && echo 0 || echo 1)" "新名字的代理（${PS#"$T/lib/"}）也被停了" "退 $rc"
done

echo "ENTRY $((N - BAD))/$N FAILED=$BAD"
[ "$BAD" = 0 ]
