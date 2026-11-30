#!/bin/bash
# run.sh —— 跑这个目录下的全部离线测试（Linux，要 Node 24 和 bash；不要 root、不要 Docker、不连外网，约 1 分钟）。
#   bash tests/run.sh
# 每个测试最后一行是「<名字> <过>/<总> FAILED=<n>」；有任何一个不过就退 1。
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
fail=0
bash "$HERE/test-entry.sh" || fail=1
for t in test-install-config test-webproxy-unit test-forward test-webproxy-robust; do
  node "$HERE/$t.mjs" || fail=1
done
echo "ALL fail=$fail"
exit "$fail"
