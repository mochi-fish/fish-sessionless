![fish-sessionless](docs/assets/banner.jpg)

<div align="center">

<sub>横幅立绘基于「大肥鱼」原始人设生成，随仓库以 MIT 授权。</sub>

<br>

**简体中文** ｜ <a href="./README_en.md">English</a>

<br>

<div>
<a href="https://github.com/mochi-fish/fish-sessionless/actions/workflows/ci.yml"><img src="https://github.com/mochi-fish/fish-sessionless/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
<a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-2A78D6?style=flat-square" alt="License: MIT"></a>
<a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-22.15%2B-1BAF7A?style=flat-square&logo=node.js&logoColor=white" alt="Node.js 22.15+"></a>
<a href="https://github.com/deepseek-ai/deepseek-harness"><img src="https://img.shields.io/badge/Host-DSH-3F4F59?style=flat-square" alt="Host: DSH"></a>
<a href="https://baka.studio/p/sessionless-architecture/"><img src="https://img.shields.io/badge/Design_Spec-sessionless--architecture-EB6834?style=flat-square" alt="Design Spec"></a>
</div>

<br>

<a href="https://baka.studio/p/sessionless-architecture/">最初完整设计稿</a> ｜
<a href="docs/zh/README.md">中文文档（正本）</a> ｜
<a href="docs/architecture/index.html">仓内架构图页</a> ｜
<a href="docs/adr/README.md">ADR 决策记录</a> ｜
<a href="packages/README.md">子包说明</a> ｜
<a href="SECURITY.md">安全报告</a>

</div>

---

**`fish-sessionless`** 是为长期陪伴型 Agent 设计的一套**「无会话分割（Sessionless）」架构**——**一份生活史，每次只带眼前合适的部分**。所有接线都做在 DSH（基于 DeepSeek Harness）的插件口子上，不改宿主源码。陪伴体缺省叫「大肥鱼」，沿用自上游成长插件 **[`mochi-fish/dsh-fish`](https://github.com/mochi-fish/dsh-fish)**。

📐 **[阅读最初完整设计稿与交互式架构图（baka.studio）](https://baka.studio/p/sessionless-architecture/)** —— 包含可按来话类型切换的交互式河道总览图、主链与受众链对比、四层记忆与原话回溯、改约事项卡、换册父链以及二十余个开源项目的洁净室取舍详录。

> [!NOTE]
> **状态：早期阶段，自用为主。** 每个包各有各的版本号，见 [`packages/`](packages/README.md)。 接口、文件格式与目录都还会变，没有版本承诺。当前仓库已公开独立子包（`config`、`fish-pack-zh`、`reldate`、`ledger-core`、`audience`、`fish-ledger`、`fish-bridge`、`fish-telegram`、`fish-subagent`、`fish-skills`，都以 `@mochi-fish/` 名下的 npm 包发布）、规范文档、隐私扫描、运行守卫、合成评测架子与录制器；配套的陪伴向上下文代理已在 **[`mochi-fish/trillion-context`](https://github.com/mochi-fish/trillion-context)**（npm 包 `@mochi-fish/trillion-context`）公开；负责认人、路由与请求改写的桥 **[`@mochi-fish/fish-bridge`](packages/fish-bridge/)** 已公开：配上 dsh-fish 和 dsh-onebot-qq 就是能聊天的整套；她专属的功能全部缺省关、连工具名一起藏。

<p align="center">
  <img src="docs/assets/architecture.svg" alt="fish-sessionless 河道流向与主链受众链分流图" width="100%">
</p>

## 🎯 要解决的四个矛盾与三条底线

一个陪伴体只有一条连续的生活时间线，却要同时面对**主人的私聊、热闹的群聊、来私聊的客人**：

- **上下文串话** —— 群里被叫到的那一轮，模型拿到的请求里如果原样躺着主人私聊的旧话，私密信息全靠模型「嘴严」硬扛。
- **工具越界翻旧账** —— 她在群聊或来客轮一调回忆、搜索或文件工具，就能翻出不该给这一轮在场读者看的旧事。
- **摘要被写歪、过时待办反复抄** —— 代码向的旧压缩规则不留人、承诺与日期；旁路模型代写摘要会抹掉她的口吻，而早就取消的旧待办又会被摘要反复抄写几十次。
- **生活史越攒越重** —— 几个月下来单会话动辄数十万乃至上百万 Token，每次请求越来越贵，换模型时还可能撞上窗口上限、图片上限或思考块漂移。

因此整套设计立下**三条不变的底线**：

1. **她只有一份生活史** —— 不按房间把她拆成几个人；不管走主链还是受众链，她的回复最终都落回同一份主日志。
2. **主人那几轮照旧** —— 主人私聊、桌面打字与她自己醒来的轮次走**主链**，带整本主册，不给日常相处加额外束缚。
3. **群和来客那几轮，出错一律按「不给」（Fail-Closed）** —— 读者算不出、配置读不到、门没留判定，一律按最严拦截；受众链拼不出来，这一轮就不发。

## 🧱 核心机制设计

### 1. 主链与受众链：各走各的路，落回同一本日志
| 维度 | 主链（主人轮 / 桌面 / 自醒） | 受众链（群聊轮 / 来客私聊轮，`P2`） |
|---|---|---|
| **谁走这条** | 主人的私聊、桌面打字、她自己醒来与夜间整理 | 每个群、每位来客各自一条独立的受众链 |
| **里面装什么** | 整条主册：近期原文 + 她自己压的折叠块 | 只装这个群或这位来客能看的近期原话与受众版摘要；**不含任何私聊及她在主册看到私聊时写的摘要/便条** |
| **怎么维持缓存** | 照既有规则放行 | 从空开始**只往后追加组装**，绝不在同一份请求上临时删消息（删一次缓存前缀就整段失效） |
| **回复落在哪** | **同一份 DSH 主日志** | **同一份 DSH 主日志**（换册后绝不走父链回翻主册） |

### 2. 四层记忆结构：「折掉的不等于丢掉」
她眼前的请求只是最上面薄薄一层，往下依次由三层托底：
1. **眼前的请求层**：按「这一轮谁在听」组装出的当轮上下文，受水位（如 256k）约束。
2. **派生物层**：她自己压的折叠块、事项卡（`P4`）、换册交接包（`P5`）、便条与自述。派生物的读者取所有来源读者的**交集**；她亲手写下的内容按写时她能看到的最严范围算。
3. **岸边证据账（`P0` 起）**：置于模型与她的工具都碰不到的目录，只往后追加 JSONL，**只存指针、消息编号与带盐 HMAC 哈希，绝不存原文**。桥、宿主插件 `fish-ledger` 与压缩代理三方各写各的文件、互相核对。
4. **只读原物层**：DSH 会话日志、`dsh-fish` 事件流、`trillion-context` 原文账本与聊天平台消息编号——**永远不改、不复制**。沿三条路（DSH 日志、压缩代理 `search_context` + `decompress`、事件流）随时可按指针取回逐字原话，取之前一律先过受众门、先查撤回墓碑。

### 3. 渐进演进的分阶段层（`P0` – `P6` · `W` · `G2`）
每一层均可独立上线、独立验证、独立成对回退，随时可以停在任意一层：

- **`P0` 只记账** → 入口信封登记、证据账与压缩代理出口请求哈希对账，她看到的一字不变。
- **`P0.5` `heard` 失败即关** → 主人的话洗净记入事件流前先只数不写，必须等 `P1` 门真挡生效后才允许落盘。
- **`P1` 按受众的工具门** → 群与来客轮默认挡住能翻旧事的工具，由 `fish-ledger` 主判、桥同表兜底，先 `audit` 观察零误挡再切 `enforce` 真挡。
- **`W` 降水位与自写折叠** → 按会话设水位上限（如 256k），越线只用中文规则包催她自己整理折叠，绝不让旁路模型代写。
- **`G2` 原话召回与多模型** → 中文单双字 BM25 + `around` 前后文展开、翻旧话内联附注相对公历日期、多模型输入判窗与切换缓截护栏。
- **`P2` 按受众拼请求** → 群与来客脱离主链，各走只装自身可见材料的受众链，桥出口二次核对收件人。
- **`P3` / `P3.5` 送达账与撤回墓碑** → 发话临界落盘平台消息号，断线重启先对账（查不清照实记「不知道到没到」，绝不盲目重发）；撤回消息记入备份外单调墓碑账本，恢复旧备份前先取并集遮盖。
- **`P4` 改约事项卡与淡忘** → 不让模型猜状态，只按明确句式将约定记为已推迟 / 已取消 / 被替代 / 转述待确认等状态；7 天无人提起自动转入「搁着」退出提醒但不删记录。
- **`P5` / `P6` 换册交接与外部记忆过滤** → 日子太长时由她先落笔，从证据账生成交接包翻入新册，主链可沿父链回查旧册（旧册永久只读）；外部记忆库待受众过滤完备后可选接入。

## 📦 当前仓库内容与开源批次

装上桥（`packages/fish-bridge`），配合 dsh-fish、dsh-onebot-qq，就能拼成能聊天的整套；不装桥时，下面这些也能各自单独用。**目前已可直接独立使用的包括：共用身份配置包、中文压缩规则包、相对日期内联注记包 `reldate v3`、证据账核心 `ledger-core`、受众与工具门纯函数 `audience`、DSH 记账把门插件 `fish-ledger`、多视图隐私扫描器、两套合成评测架子、运行守卫与 OneBot 录制器。**

| 路径 | 状态 | 说明 |
|---|---|---|
| [`docs/`](docs/zh/README.md) | ✅ 已就绪 | 中文正本（7 篇机制文档）、[英文摘要](docs/en/README.md)、[桥的模块文档](docs/zh/bridge/README.md)（12 页）、[14 篇 ADR 决策记录](docs/adr/README.md)、[仓内静态架构图页](docs/architecture/index.html) |
| [`packages/config`](packages/config/) | ✅ 已就绪 | npm [`@mochi-fish/config`](packages/config/package.json) · 共用身份配置：主人各渠道账号与称呼、陪伴体名、主会话识别与账本根（`proactiveChats` 是保留键，桥不读），schema 2 加桥用的 `bridge` 段（`bridgeView`）；缺省或核验失败一律按「没有主人」从严处理 |
| [`packages/fish-pack-zh`](packages/fish-pack-zh/) | ✅ 已就绪 | npm [`@mochi-fish/fish-pack-zh`](packages/fish-pack-zh/package.json) · 压缩代理中文规则包（消融精简版）：保留「看不出日子不要猜」「原话不改写」与亲笔记忆底线，补齐子块目录、`offset`/`limit` 内联分页、UTC+9 日期抬头与在场读者/撤回墓碑过滤说明（npm 包里带构建好的 `dist/`；从仓库用时运行 `build.mjs` 生成） |
| [`packages/reldate`](packages/reldate/) | ✅ 已就绪 | npm [`@mochi-fish/reldate`](packages/reldate/package.json) ·（`RELDATE_VERSION = '3'`）中文相对日期内联注记：纯整数日历、确定性语境跳过（引号、转述、习惯、惯用语、过去叙述、凌晨日界）与事件真实锚点换算 |
| [`packages/ledger-core`](packages/ledger-core/) | ✅ 已就绪 | npm [`@mochi-fish/ledger-core`](packages/ledger-core/package.json) · 岸边证据账核心：带盐 HMAC 指纹、渠道假名、信封与读者推导（规范角色键 `'owner'`，读旧账兼容旧别名）、单写者租约追加日志、半行隔离与三方对账 |
| [`packages/audience`](packages/audience/) | ✅ 已就绪 | npm [`@mochi-fish/audience`](packages/audience/package.json) · 受众与工具门纯函数核心：只升不降的轮次受众归约、参数级路径与同聊天媒体边界（图名表只收结构化附件）、先经 DNS 解析 A/AAAA 再判公网的 `url-public` 检查与 `qq` 操作行（规范键 `'owner'` 兼容旧别名） |
| [`packages/fish-ledger`](packages/fish-ledger/) | ✅ 已就绪 | npm [`@mochi-fish/fish-ledger`](packages/fish-ledger/package.json)（`dsh plugin --profile <名字> add @mochi-fish/fish-ledger`） · DSH 记账与受众把门插件（没配账本根时不写文件、门不挡；和桥一起装时按同一份身份配置定根）：异步写入无原文证据账与每日用量，挂接 `P1` 工具门、`url-public` 解析核验、单调撤回墓碑遮罩与内生 `readers <= currentAudience` 后置过滤 |
| [`packages/fish-bridge`](packages/fish-bridge/) | ✅ 已就绪 | npm [`@mochi-fish/fish-bridge`](packages/fish-bridge/package.json) · DSH 插件「桥」：所有渠道进她一条会话、标作者、防抖、门的桥这一侧、证据账、网址先解析再判、撤回墓碑、请求期改写；审批面板同包；功能开关全部缺省关（她专属的那些连工具名一起藏）。源是片段，发的是拼好的单文件（[ADR 0014](docs/adr/0014-bridge-source-as-slices.md)） |
| [`packages/fish-telegram`](packages/fish-telegram/) | ✅ 已就绪 | npm [`@mochi-fish/fish-telegram`](packages/fish-telegram/package.json) · Telegram 私聊与白名单群，支持话题、引用、照片和动态贴纸。在 DSH 的 Telegram 设置页配对。 |
| [`fish-live`](https://github.com/mochi-fish/fish-live) | 🧪 彩排版（单独的仓库） | npm [`@mochi-fish/fish-live`](https://www.npmjs.com/package/@mochi-fish/fish-live) · 直播：收 B 站弹幕、排队念出来、给 OBS 用的舞台页（可配 Live2D）、本机控制台，能一边播一边玩 Minecraft 或 RimWorld |
| [`packages/fish-subagent`](packages/fish-subagent/) | 🧪 新做的 | npm [`@mochi-fish/fish-subagent`](packages/fish-subagent/package.json) · 让她安全地用 DSH 自带的 subagent：分出去的只能看，带回来的写明是转述，别人的话引起的那几轮派不了活 |
| [`packages/fish-skills`](packages/fish-skills/) | 🧪 新做的 | npm [`@mochi-fish/fish-skills`](packages/fish-skills/package.json) · 让她自己写小技能，主人点头后才启用：没点过头的在 DSH 里看不见，点过头的只认点头那一刻的内容 |
| [`packages/fish-minecraft-bot`](packages/fish-minecraft-bot/) | ✅ 已就绪（不发 npm） | `v0.1.0` 桥的「我的世界」用的机器人进程（mineflayer）：只对本机开带口令的接口，由桥按配置起它；mineflayer 钉在 GitHub 的一个提交上，等它发了带这个提交的正式版再发 npm |
| [`tools/privacy-scan`](tools/privacy-scan/) | ✅ 已就绪 | npm `@mochi-fish/privacy-scan`（命令 `privacy-scan`）· `v0.3.0` 发布前隐私与指纹扫描器：支持工作树 / Git 历史多视图扫描、路径用户名与私网地址拦截、虚构号白名单校验与本机私有指纹库挂接 |
| [`tools/`](tools/README.md) | ✅ 已就绪 | 工程与上线守卫：`model-switch-check`（切模型窗口与图片上限门禁）、`proxy-ready`、`netguard`、`offline-guard`、`run-exclusive`、`scratch-guard` |
| [`evals/open-book-eval`](evals/open-book-eval/) | ✅ 已就绪 | 合成世界开卷记忆评测与多协议转发沙盒（Anthropic / OpenAI / Gemini / DeepSeek），带盲测锁与出站隐私门 |
| [`evals/recall-eval`](evals/recall-eval/) | ✅ 已就绪 | 基于合成事件流与合成日记的回忆命中评测尺子 |
| [`evals/speed`](evals/speed/README.md) | ✅ 已就绪 | 跑分：每一轮多等多久、翻旧话准不准、有没有漏给别人。`node evals/speed/run.mjs`，一两分钟，能存下来和以前比 |
| [`evals/memory-bench`](evals/memory-bench/README.md) | ✅ 已就绪 | 记性评测：问一句，该翻到的旧话在不在前几条里。自编中文题随仓库带着，也能跑 LoCoMo、BEAM、PerLTQA、LongMemEval，和 dsh-fish、trillion-context、MEMTLE 比。`node evals/memory-bench/run.mjs`，几秒 |
| [`recorder/`](recorder/README.md) | ✅ 已就绪 | npm `@mochi-fish/onebot-recorder`（命令 `onebot-recorder`、`onebot-recorder-dump`）· `v0.1.0` OneBot 全量原始帧与媒体归档录制器（独立第二 WebSocket 客户端，媒体按 SHA-256 去重，不含任何第三方协议定义） |
| [`deploy/linux-docker/`](deploy/linux-docker/README.md) | 🧪 参考部署 | Linux + Docker 从零起一只：DSH 宿主、固定转发、出网代理三个容器，加一个单独起的 OneBot；建镜像、备包、放配置、升级、退回、急停、巡检都有脚本。这套版本组合还没在真的 Docker 宿主上整套起过 |

### 分批公开计划

| 批次 | 公开内容 |
|---|---|
| **第一批与 `v0.2.0`（已公开）** | 设计文档、ADR 与架构图页；`packages/config`、`packages/fish-pack-zh`（`0.4.0`）、`packages/reldate`（`v3`）、`packages/ledger-core`（`0.1.1`）、`packages/audience`（`1.4.1`）、`packages/fish-ledger`（`0.2.3`）；`tools/privacy-scan` 与运行守卫；两套合成评测架子；OneBot 录制器；以及配套上下文管理代理 **[`mochi-fish/trillion-context`](https://github.com/mochi-fish/trillion-context)**（`v0.1.213-fish.1129`） |
| **第二批（已公开）** | `packages/fish-bridge`（桥：片段源、单文件构建产物、审批面板、`anchor-check` 上游锚点体检、`golden-request` 请求对照；个人值全部进配置，她专属的功能缺省关）、桥的模块文档与 ADR 0009–0014、`deploy/linux-docker` 参考部署 |
| **第三批** | 上线编排库与假家目录演练架子（`ops/`） |

## 🚀 快速开始与测试

先看[按用途选插件、迁移旧配置和只读自检](docs/zh/plugin-migration.md)。可以只用本体或只装压缩器。换过数据目录的人先核对主会话和账本。

只想检查现有安装，可以[下载只读检查器](https://github.com/mochi-fish/fish-sessionless/releases/tag/profile-check-v0.1.0)。解压后按包内《使用说明》运行，无需克隆仓库或安装 npm 依赖。

要求 **Node.js 22.15 或更新**（`tools/` 的 `engines.node` 是 `>=22.15`；26 上也跑过）。只想用某个包的话，直接从 npm 装（发包流程见 [npm 发包](docs/zh/npm-release.md)）：

```bash
npm install @mochi-fish/reldate                         # 库：import { annotateText } from '@mochi-fish/reldate'
npx @mochi-fish/privacy-scan --git . --head-only         # 命令行工具
dsh plugin --profile <名字> add @mochi-fish/fish-ledger   # DSH 插件
```

从源码跑测试：核心包仅使用 Node.js 内置模块，测试直接由内置 `node --test` 执行：

```bash
git clone https://github.com/mochi-fish/fish-sessionless.git
cd fish-sessionless

# 1. 共用身份配置包、相对日期注记与中文规则包测试
node --test "packages/config/test/*.test.mjs"
node packages/reldate/test-reldate.mjs
node packages/fish-pack-zh/test/test-pack.mjs

# 2. 证据账核心、受众工具门与 DSH 插件单元测试
node --test "packages/ledger-core/test/*.test.mjs"
node --test "packages/audience/test/*.test.mjs"
node --test "packages/fish-ledger/test/*.test.mjs"

# 桥：先拼单文件再测；入口自己带 FISH_BRIDGE_TEST=1，只用系统临时目录
cd packages/fish-bridge && npm run build && npm test && cd ../..

# 3. 隐私扫描器、运行守卫与 OneBot 录制器测试（tools/ 有自己的依赖，先装一次）
npm ci --prefix tools
node --test "tools/privacy-scan/test/*.test.mjs"
node tools/test/run-all.mjs
node recorder/test/test-recorder.mjs
```

所有测试仅使用虚构账号（`tools/privacy-scan/fake-ids.json`）与合成句子；若检测到目标路径位于真实运行目录（`~/.dsh`、`~/.dsh-fish`、`~/.dsh-fish-ledger`）下将直接拒绝执行。桥只在环境变量 `FISH_BRIDGE_TEST=1` 时把自己当测试副本；`npm test` 的入口自己带上它，另写的测试也要带。

## 📚 文档与 ADR 导航

中文文档为正本，推荐从 **[概览](docs/zh/overview.md)** 与 **[最初交互式设计稿](https://baka.studio/p/sessionless-architecture/)** 读起：

| 核心机制文档（`docs/zh/`） | 架构决定记录（`docs/adr/`） |
|---|---|
| • **[概览](docs/zh/overview.md)**：要解决什么、整体怎么搭、一轮怎么走、分几步做<br>• **[证据账](docs/zh/evidence-ledger.md)**：只追加的账记什么、不记什么、谁来写、怎么对账<br>• **[受众和工具的门](docs/zh/audience-gate.md)**：这一轮谁在听、哪些工具挡、门坏了怎么办<br>• **[水位](docs/zh/water-level.md)**：每次请求带多少历史、为什么绝不让别的模型代写<br>• **[记忆和原话](docs/zh/memory.md)**：四种遗忘成因、原物层回溯、约定淡忘与换册<br>• **[部署前提](docs/zh/deployment.md)**：DSH 版本、依赖插件与第一批可单独使用的部分<br>• **[已知局限](docs/zh/known-limitations.md)**：当前做不到或有代价的地方及缓解措施<br>• **[桥的模块文档](docs/zh/bridge/README.md)**：桥每个模块做什么、为什么、开关和缺省、依赖、已知局限 | • **[ADR-0001](docs/adr/0001-one-session-for-life.md)**：终身只住一条会话<br>• **[ADR-0002](docs/adr/0002-evidence-ledger-outside-model-view.md)**：证据账放在模型视野之外<br>• **[ADR-0003](docs/adr/0003-fail-closed-audience-gate.md)**：失败即关的受众工具门<br>• **[ADR-0004](docs/adr/0004-config-driven-identity.md)**：身份由单一配置驱动<br>• **[ADR-0005](docs/adr/0005-frozen-request-time-labels.md)**：冻结请求期现贴标签防缓存失效<br>• **[ADR-0006](docs/adr/0006-mem-tools-every-turn.md)**：外部记忆工具在各轮的门控取舍<br>• **[ADR-0007](docs/adr/0007-heard-writes-fail-closed.md)**：`heard` 写入失败即关<br>• **[ADR-0008](docs/adr/0008-water-level-via-forked-proxy.md)**：通过压缩代理分支控制水位<br>• **[ADR-0009](docs/adr/0009-state-dir-outside-package.md)**：桥的状态目录不在包里，只有显式环境变量才算测试<br>• **[ADR-0010](docs/adr/0010-companion-features-off-and-hidden.md)**：她专属的功能缺省关、连工具名一起藏<br>• **[ADR-0011](docs/adr/0011-inbound-debounce.md)**：传入消息先攒一会儿再送<br>• **[ADR-0012](docs/adr/0012-monotonic-tombstones.md)**：撤回墓碑只增不减<br>• **[ADR-0013](docs/adr/0013-resolve-urls-before-judging.md)**：网址先解析再判<br>• **[ADR-0014](docs/adr/0014-bridge-source-as-slices.md)**：桥的源是片段，发的是单文件 |

## 🤝 参与贡献与安全披露

- 参与贡献前请阅读 **[CONTRIBUTING.md](CONTRIBUTING.md)**。
- 安全与受众边界漏洞请按 **[SECURITY.md](SECURITY.md)** 通过 GitHub **Report a vulnerability** 私下报告，不要开公开 Issue。
- 录制器与桥接组件在本地会留存聊天消息，启用前请遵守平台规范并取得相关成员同意。

## ⚖️ 许可与致谢

全仓（代码、文档与自制配图）采用 **[MIT License](LICENSE)** 开源。

本项目使用了 **[billion-context](https://github.com/ranxianglei/billion-context)**（含其内核 **[acp-kernel](https://github.com/ranxianglei/acp-kernel)** 的部分代码）：中文规则包改写自其提示词，评测架子包含一份从其内核源码打包的消息转换函数，按其许可里的署名条款在此标明。架构设计过程中亦调研参考了万卷、`dsh-live-compact`、Comma、Cortico、DeepSeekBot 等项目的公开机制思路由洁净室独立实现；完整第三方许可原文与致谢见 **[THIRD-PARTY-NOTICES](THIRD-PARTY-NOTICES)**。

桥要和别的 DSH 插件一起工作，在代码里逐字写着 dsh-fish、dsh-onebot-qq（BSD-3-Clause）、dsh-meme、dsh-memewiki、dsh-doubao-painter、nowledge-mem-deepseek-harness、dsh-computer-use-win 和 DSH 的一些原文（段名、工具说明里的几句、报错、标签），用来认出它们；回复器照抄了 [mai_replier 模型卡](https://huggingface.co/tcmofashi/mai_replier-9b-v2p1) 里的通用规则和提示词格式（Apache-2.0）。出处和许可原文都在 THIRD-PARTY-NOTICES。「一段话分几条发」和回复器提示词里两个小标题的写法学自 [MaiBot](https://github.com/MaiM-with-u/MaiBot)，代码是自己写的。

本项目与 DeepSeek、DSH 官方没有关系。

## ⭐ Star History

<div align="center">

[![Star History Chart](https://api.star-history.com/svg?repos=mochi-fish/fish-sessionless&type=Date)](https://star-history.com/#mochi-fish/fish-sessionless&Date)

</div>

<div align="center">

_不按房间把她拆成几个人；只有一条生活时间线，每次只带眼前合适的部分。_

<br>

<a href="https://github.com/mochi-fish">
  <img src="https://avatars.githubusercontent.com/u/359321332?v=4" width="56" alt="mochi-fish" />
</a>

</div>
