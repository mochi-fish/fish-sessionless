#!/bin/sh
# 在一个小间里跑一条命令：看不见这台机器上别的文件和别的进程，只留系统自己的目录和写明的几个，路径都不变。
# 光 DSH 有终端，它读到什么就会发给模型；没有现成的干净系统用户时，用这个跑整套记性考试。
# 不要 root，靠 Linux 的用户命名空间；机器不让开的话直接报错，不会在外面接着跑。网络没有隔开。
# 用法：sh evals/whole-exam/jail.sh 要留下的目录[:再一个] 命令 [参数…]
set -eu
[ $# -ge 2 ] || { echo '用法：jail.sh 要留下的目录[:再一个] 命令 [参数…]' >&2; exit 2; }
KEEP=$1 HERE=$(pwd -P)
export KEEP HERE
shift
exec unshare --user --map-root-user --mount --pid --fork --mount-proc --kill-child sh -c '
  set -eu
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
  exec chroot "$root" sh -c "cd \"\$HERE\" && unset HERE && exec \"\$@\"" jail "$@"
' jail "$@"
