# 部署前提

**先说清楚**：这是自用为主的项目，下面写的是我们自己跑过的组合。别的版本没验过，不保证能用。桥（`@mochi-fish/fish-bridge`）配上 dsh-fish、dsh-onebot-qq 就是能聊天的整套；不装桥时，别的包也能各自单独用（见「当前仓库能单独用什么」）。

## 宿主：DSH

| 项 | 要求 |
|---|---|
| DSH 版本 | 本仓库的桥声明 `>=0.2.2-rc.5 <0.5.0`，账本声明 `>=0.2.2-rc.3 <0.5.0`。旧包（桥 0.2.11、账本 0.2.13 及更早）在 0.4 上会被跳过，先做[组合与迁移检查](plugin-migration.md)。rc.5 上审批面板由桥调用宿主的 `connection.admit` 验证访问者，见[教学与面板](bridge/teach-panel.md) |
| 用到的插件口子 | 会话事件（落盘以后通知）、工具执行前、工具执行后、工具执行、工具结果、系统提示拼装、模型请求流 |
| 加载方式 | 两种：本地插件按路径加载（放进 profile 的本地插件目录，在 profile 的 `cordis.patch.yml` 里插一行）；或者从 npm 装 `dsh plugin --profile <名字> add @mochi-fish/fish-ledger`（包里带 bundle 补丁层）。同一个 `id` 两种都挂时以 profile 那一层为准，不要两份同时挂。桥从 npm 装：`dsh plugin --profile <名字> add @mochi-fish/fish-bridge`，再在 profile 的 `cordis.patch.yml` 里手加一行 insert（包不自己加，见 [packages/fish-bridge/README.md](../../packages/fish-bridge/README.md)） |
| Node | 插件跑在宿主自带的运行时里。离线测试用 Node 22 起 |

宿主升级时要注意的几件事：

- **升级后先核对实际安装副本。** DSH 可能跳过宿主版本超出声明范围的插件。先按[选装与迁移指南](plugin-migration.md)核对内置宿主、profile 和已经启用的插件，再检查工具及账本状态。优先使用兼容当前宿主的版本。
- **宿主的接口会变。** 每次升宿主前，对照新旧两个版本标签的源码，看插件用到的接口有没有改。DSH 是开源的，按标签比代码，不要从安装包里读。
- **模型请求流口子是文档里说「只读」的。** 桥在那里改写请求（见[会话与路由](bridge/routing.md#请求期改写)），靠的是宿主现在的实现。宿主改了这一点，桥的请求改写就失效。见[已知局限](known-limitations.md)。

## 陪伴体：dsh-fish

| 项 | 要求 |
|---|---|
| 版本 | 1.0.x（1.0.2 上验过） |
| 用到的东西 | 它的事件流格式、「听到过」的写入函数、配置读取、回想工具的输出格式 |

dsh-fish 每次升级，都要拿新版重跑一遍桥和 heard 的测试：heard 靠 dsh-fish 内部函数的参数顺序和返回形状，只有拿真的包才核得到。

## 聊天：OneBot

| 项 | 要求 |
|---|---|
| QQ 接入插件 | dsh-onebot-qq 0.10 到 0.11 跑过 |
| OneBot 实现 | 任何有正向 WebSocket 的 OneBot v11 实现。我们只在一种实现上跑过 |
| 录制器 | 以第二个客户端连 OneBot 实现的正向 WebSocket，和宿主那条连接互不影响。要求实现把事件推给每个连着的客户端 |

## 压缩代理

| 项 | 要求 |
|---|---|
| 版本 | 我们用 **[`trillion-context`](https://github.com/mochi-fish/trillion-context)**（billion-context 的陪伴向 fork；npm 包名 `@mochi-fish/trillion-context`，`1.0.0` 起：这是 fork 自己的版本线，底是上游 billion-context `0.1.213`，记在包的 `package.json` 的 `trillion.upstreamBase`；更早的 `v0.1.213-fish.1129` 在 GitHub Release 上，包名还是 billion-context）。要认出跑着的是哪家的代理，看 `/__bili/health` 回的 `package`（`@mochi-fish/trillion-context`，另有 `upstreamBase`），不看版本串；1.0.0 以前的构建和上游都不带 `package`。水位、不代写、出口哈希、中文检索、内联分页与受众/墓碑过滤只有它有；原版 billion-context 0.1.213 起也接得上，只是没有这些 |
| 中文规则包 | 先在 `packages/fish-pack-zh` 下运行 `node build.mjs` 生成 `dist/fish.json`（构建产物不随 Git 跟踪），拷入代理的 `packs/` 目录；完整分层催压与子块分页说明配合 `trillion-context` 生效 |

注意：

- 代理是本机另一个进程，进程名是 node。按名字停宿主停不到它；宿主快速重启时，新宿主可能接着用旧的代理进程。换代理的包、或者要它重新加载时，停宿主以后要等旧代理进程真的退了，光看端口没人听不够。
- 代理的自动更新建议关掉，升级前先核过。

## 外部记忆库（可选）

Nowledge Mem 这类外部记忆库可以接。自动回忆、自动存建议关着（见[记忆和原话](memory.md#外部记忆库mem)）。

## 当前仓库（`v0.3.0`）能单独用什么

| 东西 | 单独能用吗 |
|---|---|
| [`packages/ledger-core`](../../packages/ledger-core/package.json)、[`packages/audience`](../../packages/audience/package.json)、[`packages/reldate`](../../packages/reldate/package.json)（`v3`） | 能。纯 JS，只用 Node 自带模块，可以单独拿去做别的项目 |
| [`packages/config`](../../packages/config/package.json) | 能。只读一份 JSON，缺省或校验失败一律按「没有主人」处理；schema 2 的 `bridge` 段只有桥用 |
| [`packages/fish-ledger`](../../packages/fish-ledger/package.json)（npm `@mochi-fish/fish-ledger`） | 能装。什么都不配时不写任何文件、门按 `off` 不挡、不改工具结果；和桥一起装、设了 `FISH_IDENTITY_FILE` 时按同一份身份配置定根、门按线上算；设了账本根（`FISH_LEDGER_DIR`，根下事先放好 `meta.json`、`salt`）才记账（落盘以后的事件、工具结果、用量、`readers/readers.jsonl`），根下有 `gate.json` 才执行 `P1` 工具门、`url-public` 解析核验、单调撤回墓碑遮罩与内生 `readers <= currentAudience` 过滤。群和来客的认人要靠桥打的信封；没有桥而门开着时，未识别轮次一律按最严拦截 |
| [`packages/fish-pack-zh`](../../packages/fish-pack-zh/package.json)（npm `@mochi-fish/fish-pack-zh`） | 能。npm 包里带缺省称呼构建好的 `dist/`；从仓库用时运行 `node packages/fish-pack-zh/build.mjs` 生成 `dist/`，放进压缩代理的规则包目录 |
| `tools/` | 能。隐私扫描（npm `@mochi-fish/privacy-scan`）、离线守卫、多模型切换检查、测试排队这些和宿主无关 |
| `evals/` | 能。只用合成的世界 |
| `recorder/` | 能（npm `@mochi-fish/onebot-recorder`）。接任何 OneBot v11 实现。有的实现拿不到嵌套转发的内层，要整包展开得自己写外挂模块（见 `recorder/README.md`；本仓库不带解包实现和任何协议定义文件） |
| [`packages/fish-bridge`](../../packages/fish-bridge/package.json)（npm `@mochi-fish/fish-bridge`） | 能装。认人、送消息、请求改写、发话都在它里面；配上 dsh-fish、dsh-onebot-qq 就是能聊天的整套。她专属的功能全部缺省关、连工具名一起藏；没配身份配置时没有主人、门按 `enforce`（见[桥的模块文档](bridge/README.md)） |

## 在 Linux + Docker 上从零起一只

[`deploy/linux-docker/`](../../deploy/linux-docker/README.md) 是一套参考部署：三个容器（DSH 宿主、固定转发、出网代理）加一个单独起的 OneBot，
从建镜像、备插件包、建家目录、放配置到升级、退回、急停、巡检都有脚本。DSH 容器只接一张没有出口的内部网络，出公网只经一个先解析再核地址的代理。
隔离做了什么、没做什么，写在它的 README 里。

那一套用的版本组合（DSH 0.2.3-alpha.2、dsh-fish 1.1.7、dsh-onebot-qq 0.11.2、`@mochi-fish/trillion-context` 1.0.0）还没有整套在真的 Docker 宿主上起过。
压缩代理、证据账插件和桥跟别的插件一样从 npm 装、钉在 `pkgs/pins.txt` 里（见它的 README）。

## 装之前

- 先在副本上跑：把 profile 整份拷到别处，用 `DSH_HOME` 指过去起一个副本宿主。证据账在副本上不会写进真账（见[证据账](evidence-ledger.md#副本写不进真账)）。
- 测试一律指向临时目录：`FISH_LEDGER_DIR` 设成测试自己建的目录。
- 不要把上线位置的插件文件本身交给测试跑：有的测试会删改插件旁边的状态文件。
