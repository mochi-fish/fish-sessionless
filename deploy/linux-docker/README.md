# 在 Linux 上从零养一只大肥鱼（Docker 参考部署）

**简体中文** ｜ [English summary](#english-summary)

这个目录是一套参考部署：在一台 Linux 服务器上，用 Docker 起一只大肥鱼——DSH（DeepSeek Harness）的网页宿主跑在容器里，
带上成长插件 dsh-fish、证据账插件 fish-ledger、陪伴向的压缩代理，经 OneBot v11 接一个专门给她用的 QQ 号，
模型用你自己的 key（缺省写的是 Gemini，经出网代理出去）。

> [!WARNING]
> **状态：脚本和配置都离线验过（见[测试](#测试)），这一版还没有在真的 Docker 宿主上从零整套起过**，
> 钉的 DSH 0.2.3-alpha.2（`.env` 的 `FISH_DSH_VERSION`）配这些插件的组合也没起过。写这一版时 npm 上已经有更新的 0.2.3-alpha.3，
> 要升照[升级 · DSH 本体](#dsh-本体)做。
>
> 压缩代理（[`@mochi-fish/trillion-context`](https://github.com/mochi-fish/trillion-context)，billion-context 的 fork）、证据账插件（[`@mochi-fish/fish-ledger`](../../packages/fish-ledger/)）
> 和桥（[`@mochi-fish/fish-bridge`](../../packages/fish-bridge/)）都从 npm 装、钉在 `pkgs/pins.txt` 里。
> 水位线和规则包靠压缩代理、门靠证据账插件，这两样少了哪样 `bin/fetch-pkgs.sh` 都停。
> 见[证据账插件和桥](#证据账插件和桥)。只钉证据账插件、不钉桥时这套能起、能在 QQ 上收发，但还不是完整的大肥鱼。

- [架构](#架构)
- [隔离做了什么，没做什么](#隔离做了什么没做什么)
- [从零装](#从零装)
- [日常：看网页、急停、门、巡检](#日常)
- [升级](#升级) ／ [退回](#退回)
- [备份](#备份)
- [文件一览](#文件一览) ／ [测试](#测试)

## 架构

```mermaid
flowchart LR
  you["你的电脑（浏览器）"] -- "ssh -L 3080" --> pub["宿主 127.0.0.1:3080"]
  subgraph int["fish-int：internal 网络（没有缺省路由，宿主网桥上不配地址）"]
    dsh["fish-dsh<br/>DSH + 插件 + 压缩代理<br/>她的 uid"]
    egress["fish-egress<br/>固定转发"]
    proxy["fish-proxy<br/>HTTP 代理 + DNS"]
  end
  pub --> egress
  egress -- "网页 3080" --> dsh
  dsh -- "WS 4002 / HTTP 3000" --> egress
  egress -- "fish-onebot 网络" --> onebot["OneBot 容器<br/>（onebot/，单独起）"]
  onebot --> qq(("QQ"))
  dsh -- "代理 3128 / DNS 53" --> proxy
  proxy -- "fish-web 网络<br/>只连核过的公网地址" --> net(("公网：模型接口、网页"))
```

图里的 `fish` 是 `.env` 的 `FISH_NAME`。

| 容器 | 做什么 | 接哪几张网 |
|---|---|---|
| `fish-dsh` | DSH 网页宿主、插件、压缩代理（DSH 分离出去的子进程）。她的工具都在这个容器里、以她的 uid 跑 | 只接 `fish-int` |
| `fish-egress` | 三条写死的 TCP 转发：DSH → OneBot 的 WS、HTTP；宿主回环上发布的网页口 → DSH。每条只认一个来源地址 | `fish-int`、OneBot 的网 |
| `fish-proxy` | 出网代理：HTTP 代理（https 走 CONNECT，明文只许 GET / HEAD）＋ 只答公网地址的 DNS | `fish-int`、`fish-web` |
| OneBot（`onebot/`） | QQ 那一头。参考写法用 SnowLuma 的官方镜像；换任何 OneBot v11 实现都行 | 自己建的 `fish-onebot` |

三个 fish 容器用同一个镜像（`image/Dockerfile`：Node 24 + 钉死版本的 DSH 和 pnpm），同一个非 root 用户，不带任何能力。
她的全部数据在宿主的 `FISH_DATA`（缺省 `/opt/fish`）下面：

```
/opt/fish/
  home/       她的家目录（容器里的 /var/lib/fish）：DSH 的 profile 和会话、dsh-fish 的数据、证据账、压缩代理的账本
  pkgs/       插件包和规则包生成器（bin/fetch-pkgs.sh 备好；容器里只读）
  secrets/    onebot-token、model.env（root 的，600）
  records/    每次操作的记录（构建、init、装配置、改门、升级）
  backups/    升级前的备份
  monitor/    巡检结果
```

## 隔离做了什么，没做什么

### 做了的

- **DSH 容器没有出口。** 它只接一张 internal 网络：没有缺省路由、没有全局 IPv6，宿主网桥上也不配地址，所以连不到宿主、局域网、公网，
  只够得着旁边两个容器的固定地址。
- **到 QQ 只有两条固定转发。** 转发容器只开 WS 和 HTTP 两个口，只认 DSH 的地址；网页口只认宿主那一侧来的连接，而且只发布在宿主的 127.0.0.1 上。
- **出网先解析再核。** 代理只认 DSH 的地址；连之前自己解析名字，每个地址都核是公网（私网、CGNAT / tailnet、回环、链路本地、
  文档 / 测试保留段、组播、保留段、它自己出口的公网地址、`FISH_PROXY_DENY_CIDRS` 里写的，一律拒），只连核过的那个地址；
  端口只放 80 / 443 / 8080 / 8443，明文 http 只许 GET / HEAD；IPv6 不出。它自带的 DNS 只答公网的 A 记录。
- **容器本身收紧。** 非 root、`cap_drop: ALL`、`no-new-privileges`；转发和代理的根文件系统只读；内存、进程数有上限。
- **秘密不进仓库、不进命令行。** 模型的 key 只在 `secrets/model.env`（root 的，600），由 compose 交给 DSH 容器；
  OneBot 的口令只经环境变量传进一次性容器，写进她的 `cordis.patch.yml`。
- **root 不顺着她能改的路径写东西。** 她家目录里的东西一律在一次性容器里以她的 uid 读写（`--network none`，装依赖的那两步除外）。
- **证据账的门。** 别人（群友、来私聊的客人）引起的那几轮，只放行 `acp_status`（`FISH_GATE_MODE=enforce`，`bin/gate.sh` 随时改）。
- **巡检。** `monitor/check.sh` 只读地核：容器健康、网络还是隔离的（在 DSH 容器里以她的 uid 真去连内网各段，要全不通；经代理去内网要全被拒）、
  该通的通、配置文件没被改过。

### 没做的（已知局限）

只写现象和缓解。

| 现象 | 缓解 |
|---|---|
| **她看得到模型的 key 和 OneBot 的口令。** key 在 DSH 容器的环境变量里，口令在她家目录的配置里；她的工具和 DSH 在同一个容器、同一个 uid | 给她单独开一把 key（设用量上限、只开要用的模型）；QQ 号专号专用。怀疑漏了就换：改 `secrets/model.env` 后 `docker compose up -d dsh`；口令在 OneBot 那边和 `secrets/onebot-token` 一起改，再 `RESTART=1 bin/install-config.sh` |
| **插件层的限制管不到容器里的直接调用。** 门、群白名单、私聊策略都在插件里；同一个容器里不经插件发出的连接不受它们管 | OneBot 那一头自己也配好这个号能进的群和私聊范围（实现支持的话）；`FISH_PERMISSION_PRESET` 换成 `workspace-write` 或 `read-only` 能收窄很多，代价是她的一轮会停下来等人在网页上批准 |
| **公网是放开的。** 代理只看目的地址是不是公网，不看域名、不看内容 | 家目录里别放和她无关的东西；要只放几个域名，得在这套前面另加一层出口（这里没带） |
| **她改得动自己的配置。** 家目录（含 `cordis.patch.yml`、证据账的 `gate.json`）属主是她的 uid | 巡检的 `config_drift` 会报 sha256 变了；用 `bin/install-config.sh`、`bin/gate.sh` 改回 |
| **你的网络里别的公网地址。** 代理只认得私网段和它自己出口的那个公网地址 | 有一段公网地址（固定 IP 段、同机房的机器）就写进 `FISH_PROXY_DENY_CIDRS`；`FISH_MONITOR_LAN_TARGETS` 写几台必须连不上的机器让巡检量 |
| **OneBot 容器隔离弱。** QQ 客户端要 `SYS_PTRACE`、`seccomp=unconfined`，它手里是 QQ 的登录态 | 只给它这一个用途、不挂宿主别的目录；端口只发布在宿主回环上；镜像钉 digest |
| **装依赖的两步直接上网。** `bin/init-home.sh`、`MODE=apply bin/upgrade.sh` 的一次性容器接 docker 缺省网直接去 npm / GitHub，不经出网代理 | 它们不起 DSH、不连 QQ 和模型；插件包都核 sha256；要和以前装出来的依赖一模一样，用 `WANT_LOCK_SHA` 钉锁文件 |
| **镜像构建不完全可复现。** DSH 的依赖在构建时现解析 | 构建记录（上下文 sha256、各版本）在 `records/build-*`；好用的镜像留着（`docker save` 存一份），退回用 `ADOPT=1` |
| **网页能看她的全部会话。** 宿主上能用 docker 的人都拿得到带口令的网页地址 | 管住宿主上的 sudo 和 docker 组 |
| **CPU 不限，磁盘不限。** | 巡检报磁盘和内存余量 |
| **时区。** 证据账建根时记下当时的时区偏移 | 第一次装之前定好 `TZ`，之后别改 |
| **桥要自己钉上。** 认人、路由、请求改写都在桥里；`pkgs/pins.txt` 里没钉桥时，证据账插件认不出一轮是谁引起的，按最严的挡 | 见[证据账插件和桥](#证据账插件和桥) |

仓库层面的已知局限见 [`docs/zh/known-limitations.md`](../../docs/zh/known-limitations.md)。

## 从零装

要的东西：

- 一台 Linux x86_64 服务器（arm64 没试过），Docker Engine，Docker Compose **2.24 以上**（用到 `configs.content`），`python3`、`flock`（巡检用）、`git`、`curl`；
- 一个专门给她用的 QQ 号（别用自己的号）；
- 一把模型的 key（缺省写的是 Google 的 Gemini；别的提供方见 `.env` 的「模型」那段）；
- 留 20 GB 以上的磁盘。

下面的命令都在仓库的 `deploy/linux-docker/` 目录里跑，路径按缺省的 `FISH_DATA=/opt/fish`、`FISH_NAME=fish` 写。

### 1. 填 `.env`

```bash
sudo cp .env.example .env && sudo chmod 600 .env
sudo ${EDITOR:-vi} .env
```

一定要改的：`FISH_OWNER_QQ`（主人的号）、`FISH_BOT_QQ`（她的号）、`FISH_OWNER_NAME`（她怎么叫主人）、`TZ`。
群缺省一个都不进（`FISH_GROUPS` 空），私聊缺省只有主人（`FISH_DM_POLICY=open`、`FISH_ALLOW_ALL_USERS=false`）。
内部网络缺省用文档保留段 `198.51.100.0/24`，不会和局域网、tailnet、docker 自己的地址池撞；要改就那五个地址一起改。
值里不能有 `$`。

### 2. 起 OneBot，登录她的 QQ 号

参考写法是 SnowLuma（第三方项目：源码只许非商业使用，二进制另受它的 EULA 和隐私说明约束；先去读，同意了再用）。

```bash
cd onebot
sudo cp .env.example .env && sudo chmod 600 .env
sudo ${EDITOR:-vi} .env        # 读过 SnowLuma 的 LICENSE / EULA / PRIVACY 后两个 ACCEPT 写 1；VNC_PASSWD 自己生成
sudo docker compose up -d
cd ..
```

- 扫码登录：在你的电脑上 `ssh -L 6081:127.0.0.1:6081 <服务器>`，浏览器开 `http://127.0.0.1:6081`（noVNC，口令是 `VNC_PASSWD`），用她的号扫码。
- 管理面板：`ssh -L 5099:127.0.0.1:5099 <服务器>`，开 `http://127.0.0.1:5099`（初始密码在 `docker logs fish-onebot` 里）。给这个号开 OneBot v11：
  - 正向 WebSocket 服务，端口 4002；HTTP 服务，端口 3000；两个都设**同一个** access token（自己生成，比如 `openssl rand -hex 24`）；
  - 上报自己发的消息打开；内置的状态命令关掉；
  - 这两个口不用发布到宿主，大肥鱼经 docker 网络连。
- 看健康：`sudo docker ps` 里 `fish-onebot` 是 healthy（健康检查是本仓库写的 `onebot/healthcheck.cjs`，要登录以后才会过）。

换别的 OneBot v11 实现也行：容器名是 `FISH_ONEBOT_HOST`、在 `FISH_ONEBOT_NET` 这张网上、开着上面两个服务、带 access token。

### 3. 放秘密

```bash
sudo install -d -m 700 -o root -g root /opt/fish/secrets
sudo sh -c 'umask 077; cat > /opt/fish/secrets/onebot-token'   # 粘贴上一步的 access token，回车，Ctrl-D
sudo sh -c 'umask 077; cat > /opt/fish/secrets/model.env'      # 写一行 GEMINI_API_KEY=你的key，回车，Ctrl-D
```

`model.env` 里那个变量名要和 `.env` 的 `FISH_MODEL_KEY_ENV` 一样。别把它们写进命令行参数（会留在 shell 历史和进程列表里）。

### 4. 构建镜像

```bash
sudo bin/build-image.sh
```

DSH 从 npm 装、版本钉在 `.env` 的 `FISH_DSH_VERSION`；构建记录在 `/opt/fish/records/build-*`。

### 5. 备插件包

```bash
sudo bin/fetch-pkgs.sh
```

照 `pkgs/pins.txt` 从 npm 下载压缩代理 `@mochi-fish/trillion-context`、`dsh-onebot-qq`、`@ssamurias/dsh-fish`、证据账插件、桥（钉了的话），
逐个核 sha256（见[证据账插件和桥](#证据账插件和桥)）；从本仓库 `packages/` 拷中文规则包的生成器。都放进 `/opt/fish/pkgs/`。没钉压缩代理或证据账插件就停。

### 6. 建家目录和 DSH profile

```bash
sudo bin/init-home.sh
```

在一次性容器里（她的 uid）建 `/opt/fish/home`、用 DSH 的网页模板建 profile、按顺序装插件、核装出来的东西。只跑一次：profile 已经在就拒。

### 7. 放配置

```bash
sudo bin/install-config.sh
```

按 `.env` 和 `config/` 下的模板写 `cordis.patch.yml`（OneBot、模型路线、权限预设，装了桥的话还有桥；证据账插件靠它自己的 bundle 挂上）、压缩代理的配置和中文规则包、
身份配置、dsh-fish 的配置，第一次还建证据账的根（盐、门）。改了 `.env` 以后再跑一次就行；她在跑时加 `RESTART=1`。

### 8. 起

```bash
sudo docker compose up -d
sudo docker compose ps          # 三个都要 healthy；DSH 第一次起要一两分钟
```

### 9. 打开网页

```bash
sudo docker logs fish-dsh 2>&1 | grep 'dsh web: http' | tail -n 1
```

在你的电脑上 `ssh -N -L 3080:127.0.0.1:3080 <服务器>`，把上面那行网址的主机和端口换成 `127.0.0.1:3080` 再打开。
网址里带着口令，别贴到别处。

### 10. 跟她说第一句话

用主人的 QQ 私聊她的号。她第一次醒来就是从这里开始的。

### 11. 定时巡检

```bash
sudo monitor/check.sh           # 先手动跑一次，看 /opt/fish/monitor/latest.json
sudo crontab -e                 # 照 monitor/cron.example 加一行
```

## 日常

| 要做的 | 命令 |
|---|---|
| 看状态 | `sudo docker compose ps`；`sudo monitor/check.sh` |
| 看日志 | `sudo docker logs --tail 200 fish-dsh`（停机时入口脚本打一行 `FISH-STOP-REPORT`） |
| 停 / 起 | `sudo docker compose stop` ／ `sudo docker compose up -d`（停的时候先停 DSH、再等压缩代理真退出，最多一分钟） |
| **急停** | `sudo bin/estop.sh`（只停她）；`sudo ALL=1 bin/estop.sh`（连转发和代理）；`sudo ONEBOT=1 bin/estop.sh`（再让 QQ 号下线） |
| 看门 | `sudo bin/gate.sh show` |
| 门改成只记不挡 | `sudo bin/gate.sh audit`（不用重启，插件每分钟现读） |
| 门切回真挡，顺便放开网页工具 | `sudo ALLOW_TOOLS=acp_status,web_fetch,web_search bin/gate.sh enforce` |
| 改了 `.env`（群、称呼、模型…） | `sudo RESTART=1 bin/install-config.sh`（等她空闲 → 停 → 放 → 起） |

退出码都写在各脚本的头注释里。`2` 一律是「拒了，什么都没动」。

## 升级

### 插件（压缩代理、dsh-onebot-qq、dsh-fish、桥、证据账）

1. 改 `pkgs/pins.txt` 那一行的版本、地址、sha256、文件名（sha256 自己从发布页 / npm 核过再填）；规则包的生成器跟着仓库走（`git pull`）。
2. 备包、看要换什么、换：

```bash
sudo bin/fetch-pkgs.sh
sudo MODE=check bin/upgrade.sh     # 只列出来，不停她
sudo MODE=apply bin/upgrade.sh     # 等她空闲 → 停 → 备份 → 换 → 核 → 起 → 等健康
```

换的那一步不对会自动装回备份、起回来（退 4）。升完看一眼她的工具列表里插件的工具还在不在（见下一节「兼容检查」）。
`install-config.sh` 不改 `~/.dsh-fish/config.json`（只在第一次放）：新版 dsh-fish 加了设置项的话，读它的发布说明自己改。

### DSH 本体

```bash
sudo docker compose stop dsh
sudo tar -C /opt/fish -czf /root/fish-home-before-dsh.tgz home    # 整份备份她的家目录
sudo ${EDITOR:-vi} .env            # 改 FISH_DSH_VERSION，FISH_IMAGE 换一个新 tag（旧镜像留着退回用）
sudo bin/build-image.sh
sudo docker compose up -d
```

**兼容检查会悄悄跳过插件**：DSH 看插件声明的宿主版本范围，新版本不在范围里，整个插件不加载、不报错。
升完在网页上看她的工具还在不在；被跳过的话，先确认那个插件在新版上能用，再在 DSH 停着时用新版自带的命令行开豁免（只认这一对精确版本；
`1500:1500` 换成你的 `FISH_UID:FISH_GID`，`fish` 换成你的 `FISH_DSH_PROFILE`）：

```bash
sudo docker compose stop dsh
sudo docker run --rm --network none --user 1500:1500 -e HOME=/var/lib/fish -v /opt/fish/home:/var/lib/fish \
  --entrypoint dsh fish-dsh:<新 tag> plugin --profile fish allow-version <包名>@<版本> --dsh-version <新 DSH 版本> --accept-risk
sudo docker compose up -d
```

### OneBot

改 `onebot/.env` 的 `SNOWLUMA_IMAGE`（钉 digest），`cd onebot && sudo docker compose pull && sudo docker compose up -d`。登录态在 `onebot/data/` 里，不用重新扫码。

## 退回

| 退什么 | 怎么退 |
|---|---|
| 插件 | `sudo MODE=rollback bin/upgrade.sh`（装回最近一次 apply 的备份；`BACKUP=<目录>` 指定别的） |
| DSH 本体 | `.env` 的 `FISH_IMAGE`、`FISH_DSH_VERSION` 改回去 → `sudo ADOPT=1 bin/build-image.sh`（不构建，把旧镜像记成当前）→ `sudo docker compose up -d`。新版写过的数据旧版不一定读得了：读不了就停下、把升级前的家目录备份解回去 |
| 配置 | 改回 `.env` 再 `sudo RESTART=1 bin/install-config.sh`；每个被换掉的文件旁边有 `.bak-<时间>` |
| 门 | `sudo bin/gate.sh enforce`（或 `audit`、`off`）；旧的在 `gate.json.bak-<时间>` |

## 备份

要留的：`/opt/fish/home`（她的一切：会话、成长、证据账、压缩代理的账本）、`/opt/fish/secrets`、`deploy/linux-docker/.env`、`onebot/.env`、`onebot/data/`（QQ 登录态）。
停着备最稳（`sudo docker compose stop` 以后 `tar`）。**证据账的盐（`home/.dsh-fish-ledger/salt`）丢了旧账就全对不上**；它只在第一次建，之后谁都不会换它。
备份里是她和主人的全部原话，按私密数据保管。

## 证据账插件和桥

这两样是本仓库自己的 DSH 插件，和别的插件一样从 npm 装、钉在 `pkgs/pins.txt` 里（版本、地址、自己算的 sha256）：

- **证据账插件**（[`@mochi-fish/fish-ledger`](../../packages/fish-ledger/)）：门（群和来客那几轮能用哪些工具）和证据账。
  必须钉：没钉它 `bin/fetch-pkgs.sh` 就停，`bin/init-home.sh`、`bin/install-config.sh` 也拒。它带 bundle，装上就挂进 profile，`cordis.patch.yml` 里不写它。
- **桥**（[`@mochi-fish/fish-bridge`](../../packages/fish-bridge/)）：认人（谁在说话、这一轮该给谁看）、把所有 QQ 聊天接进她的一份生活史、请求改写、发话。
  可以不钉；没钉时证据账插件认不出一轮是谁引起的，按最严的挡；QQ 消息按 dsh-onebot-qq 自己的方式进会话。

压缩代理 `@mochi-fish/trillion-context`（billion-context 的 fork）也是这样从 npm 装、钉在同一个文件里：水位线、中文规则包、配置模板都是照它写的，
没钉它 `bin/fetch-pkgs.sh` 就停，`bin/init-home.sh`、`bin/install-config.sh` 也拒。它的配置和账本在 `~/.config/trillion-context/`、
`~/.local/state/trillion-context/`；容器入口认它新旧两种命令行（`/trillion-context/`、`trillion-proxy`，以及 fork 以前的 `/billion-context/`）。
它那一行的 sha256 也照下面同样的办法自己算。

两样都适用的：

- `pkgs/pins.txt` 里钉的 sha256 是从 npm 把 tgz 下下来自己算的（npm 给的 integrity 是 sha512，不能直接填）；升版本时同样自己算。
- 它们的依赖（`@mochi-fish/config`、`audience`、`ledger-core`，桥另有 `reldate`，都钉精确版本）由 `dsh plugin add` 从 npm 现装，两样用同一份。
  `bin/init-home.sh`、`bin/upgrade.sh` 装完都核一遍：从插件自己的目录解析出来的版本等于它钉的版本。`bin/install-config.sh`、`bin/gate.sh`
  用的也是证据账插件装着的那一份（版本不对就拒，退 2）。
- 两样都从 DSH 容器的环境变量 `FISH_IDENTITY_FILE`（compose 给的，指向 `~/.config/fish/identity.json`）找身份配置，门和账落在同一个根 `~/.dsh-fish-ledger`。

桥另外要知道的：

- 新装照[从零装](#从零装)走；已经在跑、后来才钉桥的：`sudo bin/fetch-pkgs.sh` → `sudo MODE=apply bin/upgrade.sh` → `sudo RESTART=1 bin/install-config.sh`（会重启两次）。
- `pkgs/pins.txt` 里钉的是写这套配方时的版本，不是最新的。钉的这一版桥要 DSH 0.2.3-alpha.2 起、0.3 以前（`.env` 的 `FISH_DSH_VERSION`）。DSH 的版本不在它声明的范围里，宿主会悄悄跳过整个插件。
  要换新版，桥、证据账插件和 DSH 一起换，各自要什么版本看它们 `package.json` 的 `engines.dsh`。
- `bin/install-config.sh` 看到它钉着、profile 里也装上了，才往 `cordis.patch.yml` 里加它那一项 insert（按包名挂，`config` 只写身份配置的路径；
  桥 0.3.0 起包自带一项，编号一样，用的是这里写的这一项），
  把身份配置升到 schema 2、写上 `bridge.profile`，并在桥的状态目录 `~/.dsh/fish-bridge/` 里放防抖设置 `local-bridge.debounce.json`
  （同一个聊天接连来的几条攒 10 秒、最多 60 秒再一起送；只在没有时放，之后是她的）。钉着却没装上：拒（退 2）。
- 主人的称呼、她的名字最好是桥认得的叫法（不带空白、标点，不是代词，见 [`packages/config/SCHEMA.md`](../../packages/config/SCHEMA.md#叫法的规矩)）。
  桥 0.3.0 起用不上就换成缺省的叫法，装的时候说一句；更早的桥只认 1–8 个字，不认就整次不写（退 3）。
- 她专属的功能（帮手、教学、游戏、画图等）全部缺省关：身份配置里不写 `features` 就都不开。要开先读[桥的模块文档](../../docs/zh/bridge/README.md)。
- 桥的状态目录里有聊天原文（群近况、防抖攒着的），按私密数据备份。`bin/upgrade.sh`、`RESTART=1 bin/install-config.sh` 等她空闲时，
  也等那里没有防抖攒着没送的（`local-bridge.debounce-pending.json`）。

## 文件一览

| 路径 | 是什么 |
|---|---|
| `.env.example` | 全部可调的值（拷成 `.env`）。compose 和 `bin/` 都只读这一份 |
| `compose.yaml` | 三个 fish 容器、两张网、转发和代理的配置（从 `.env` 填） |
| `image/Dockerfile`、`image/bin/` | 镜像；容器里用的脚本：入口（停机顺序）、init、装配置、改门、升级插件、转发、出网代理、网络探针、健康检查 |
| `bin/` | 宿主上用的脚本（都要 root）：`build-image.sh`、`fetch-pkgs.sh`、`init-home.sh`、`install-config.sh`、`gate.sh`、`estop.sh`、`upgrade.sh`，共用 `lib.sh` |
| `config/` | 模板：`cordis.patch.yml`、压缩代理、dsh-fish、身份配置、证据账（门、heard 开关）、桥的防抖 |
| `pkgs/pins.txt` | 插件包的版本、地址、sha256 |
| `onebot/` | OneBot 的参考 compose（SnowLuma，只拉官方镜像，不打包它）和本仓库写的健康检查 |
| `monitor/` | 只读巡检和 cron 写法 |
| `tests/` | 离线测试 |

## 测试

```bash
bash tests/run.sh
```

Linux 上跑，要 Node 24 和 bash，不要 root、不要 Docker、不连外网，约 1 分钟：

| 测试 | 测什么 |
|---|---|
| `test-entry.sh` | 容器入口：拒起的几种情况、起的参数、收到 TERM 先停 dsh 再停压缩代理并等它真退出、代理不理 TERM 时 KILL、dsh 自己退时带着退出码退 |
| `test-install-config.mjs` | 拿 `.env.example` 在临时家目录里装一遍配置：证据账插件没钉、没装上、依赖版本不对时什么都不写，占位全换掉、JSON 都能解析、身份配置认得、证据账的根建对、第二次不改东西、参数不对什么都不写、钉了桥又装上了时加桥那一项并把身份配置升到 schema 2（钉了没装上拒、桥钉的 config 版本不对拒、旧桥不认称呼拒、新桥用不上称呼只说一句）、改门（证据账插件不在时拒） |
| `test-webproxy-unit.mjs` | 出网代理的地址分类（各段头尾和紧挨着的公网地址）、主机名、CONNECT 目标、DNS 报文、配置校验 |
| `test-webproxy-robust.mjs` | 真起代理、接假上游：坏状态码不崩、客户端走了上游跟着断、隧道和明文的时长上限、连接数上限、自家公网地址 |
| `test-forward.mjs` | 真起转发：放行的来源连得通、别的来源立刻断、目标连不上不崩、配置写错退 2 |

另外离线能核的：`docker compose config`（两份 compose，用临时的 `.env`）、`bash -n` 和 shellcheck（`.shellcheckrc` 在这个目录）、`node --check`、`python3 -m py_compile monitor/check.py`。

## English summary

A reference deployment for running one 大肥鱼 (the companion) on a Linux server with Docker. **Status: scripts and configs are
validated offline (compose config, bash -n / shellcheck, the tests in `tests/`); this exact version has not yet been run end-to-end
on a real Docker host, and neither has the pinned DSH 0.2.3-alpha.2 with these plugins (npm already has 0.2.3-alpha.3; to move to it,
follow the DSH upgrade steps below). The compression proxy (`@mochi-fish/trillion-context`, a fork of billion-context, required: the
water level and the rule pack are written for it), the ledger plugin (`@mochi-fish/fish-ledger`, required: the tool gate lives there) and
the bridge (`@mochi-fish/fish-bridge`, optional) are installed from npm like the other plugins and pinned in `pkgs/pins.txt`
(version, URL, a sha256 computed from the downloaded tgz); without the proxy or the ledger plugin `bin/fetch-pkgs.sh` stops. The pins are the versions this
recipe was written with, not the latest; the pinned bridge needs DSH 0.2.3-alpha.2 or later (before 0.3).**

- **Architecture.** Three containers from one image (Node 24 + pinned DSH and pnpm), one non-root uid, no capabilities:
  `fish-dsh` (DSH web host, plugins, the context-compression proxy) sits only on an *internal* network with no default route;
  `fish-egress` provides fixed TCP forwards (DSH → OneBot WS/HTTP, host-loopback web UI → DSH), each accepting one source address;
  `fish-proxy` is the only way out: an HTTP proxy that resolves names itself, accepts only public addresses, connects to the checked
  address, allows CONNECT to 80/443/8080/8443 and plain GET/HEAD, no IPv6, plus a DNS server that only answers public A records.
  OneBot (QQ) runs separately (`onebot/`, reference compose for SnowLuma's official image — third-party, non-commercial source licence
  plus EULA; read them first; any OneBot v11 implementation works).
- **Known limitations** (see the table above): the model key and the OneBot token are visible to her tools (same container, same uid) —
  use a dedicated, spend-limited key and a dedicated QQ account; plugin-level rules do not govern direct calls from inside the container;
  public internet is open by design (no domain allow-list); she can edit her own config (the monitor reports drift); the OneBot container
  needs `SYS_PTRACE` and `seccomp=unconfined`; the dependency-install steps go out directly, not via the proxy; no CPU/disk limits.
- **Install.** Fill `.env` → start OneBot, log in her QQ account, enable WS 4002 + HTTP 3000 with one access token → put
  `secrets/onebot-token` and `secrets/model.env` (root, 600) → `bin/build-image.sh` → `bin/fetch-pkgs.sh` → `bin/init-home.sh` →
  `bin/install-config.sh` → `docker compose up -d` → open the web UI through `ssh -L 3080:127.0.0.1:3080` with the URL from `docker logs`.
- **Operate.** Emergency stop `bin/estop.sh` (`ALL=1`, `ONEBOT=1`); tool gate `bin/gate.sh show|enforce|audit|off`; read-only monitor
  `monitor/check.sh` (cron example included).
- **Upgrade / roll back.** Plugins: edit `pkgs/pins.txt` → `bin/fetch-pkgs.sh` → `MODE=check|apply|rollback bin/upgrade.sh`
  (auto-restores on failure). DSH: new `FISH_DSH_VERSION` and image tag → `bin/build-image.sh` → `docker compose up -d`; DSH may silently
  skip plugins whose declared host range does not include the new version (grant an exact-version exemption with the new CLI while
  DSH is stopped); roll back with the old tag and `ADOPT=1 bin/build-image.sh`.
- **Tests.** `bash tests/run.sh` on Linux (Node 24, no root, no Docker, no network).
