#!/bin/sh
# 在一个小间里跑一条命令：看不见这台机器上别的文件和别的进程，只留系统自己的目录和写明的几个，路径都不变。
# 网也隔开：连不上本机开着的服务和局域网，出门只到得了 registry.npmjs.org 和 api.deepseek.com，要换就设 JAIL_HOSTS=主机[:端口],再一个。
# 环境变量也只带语言、时区、路径这几样进去，要别的就写在命令前面：env 名字=值 命令…；密钥别这么写，用管道递。
# 光 DSH 有终端，它读到什么就会发给模型；没有现成的干净系统用户时，用这个跑整套记性考试。
# 不要 root，靠 Linux 的用户命名空间；机器不让开的话直接报错，不会在外面接着跑。
# 用法：sh evals/whole-exam/jail.sh 要留下的目录[:再一个] 命令 [参数…]
set -eu
[ $# -ge 2 ] || { echo '用法：jail.sh 要留下的目录[:再一个] 命令 [参数…]' >&2; exit 2; }
# chroot、ip 有的账号的 PATH 里没有
export PATH="$PATH:/usr/sbin:/sbin"
[ -n "${JAIL_DOOR:-}" ] || exec node "$(dirname "$0")/lib/door.mjs" "$0" "$@"
KEEP=$1 HERE=$(pwd -P)
export KEEP HERE
shift
exec unshare --user --map-root-user --mount --pid --net --fork --mount-proc --kill-child sh -c '
  set -eu
  if command -v ip >/dev/null; then ip link set lo up
  else perl -e "socket(S, 2, 2, 0) && ioctl(S, 0x8914, \$_ = pack(q(Z16 s x22), q(lo), 1)) or die qq(\$!\n)"; fi
  root=$(mktemp -d)
  mount -t tmpfs tmpfs "$root"
  for d in /bin /sbin /lib /lib32 /lib64 /libx32 /usr /etc /dev /proc /sys; do
    if [ -L "$d" ]; then cp -P "$d" "$root$d"
    elif [ -d "$d" ]; then mkdir "$root$d"; mount --rbind "$d" "$root$d"; fi
  done
  mkdir -m 1777 "$root/tmp"
  # 有的机器上它是个链接，指到被盖住的 /run 里
  dns=$(realpath -m /etc/resolv.conf)
  if [ ! -e "$root$dns" ] && [ -e "$dns" ]; then mkdir -p "$root${dns%/*}"; cp "$dns" "$root$dns"; fi
  IFS=:
  for d in $KEEP; do d=$(realpath "$d"); mkdir -p "$root$d"; mount --bind "$d" "$root$d"; done
  unset IFS KEEP
  mkdir "$root/door"
  mount --bind "$JAIL_DOOR" "$root/door"
  mount --bind "$JAIL_NODE" "$root/door/node"
  exec chroot "$root" sh -c "cd \"\$HERE\" && unset HERE && exec /door/node /door/door.mjs in \"\$@\"" jail "$@"
' jail "$@"
