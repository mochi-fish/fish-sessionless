# 运维开关

装好以后怎么看它在不在跑、状态和开关文件都在哪、哪些文件里有聊天原文、怎么停。还有两个缺省关的运维功能：开机钉住她会话的模型、维护助手的渠道。

## 状态目录

- 插件配置的 `stateDir`；不写是 `<DSH_HOME>/fish-bridge`。
- 不在包里（[ADR 0009](../../adr/0009-state-dir-outside-package.md)）：升级、重装包不会冲掉状态，测试也不会碰到线上的状态。
- 解析出来在任何 `node_modules` 下面，桥不起（status 也写不出来）。
- 在她的路径门里：她的文件工具碰不到（`bridge.privacy.blockBridgeDir`，缺省 `true`）。
- 文件名都带 `local-bridge.` 前缀。

## 怎么看它在跑

- 状态目录的 `local-bridge.status.json`：启动时间、各功能的状态和计数。**只有计数和词**，不含聊天原文、号码、主机名、绝对路径（路径写成 `~/…`）。有事件时才落盘，安静时段可能几分钟不更新。
- 身份配置读得怎么样，看 `status.identity.file`：`ok`，或者用不了的原因：文件那一层的 `no-file`、`bad-path`、`unreadable`、`too-large`、`not-utf8`、`not-json`、`invalid`（有一处不对，比如 `bridge` 段多了一个认不得的键），给桥的那一层的 `no-owner`。不是 `ok` = 没有主人，日志里告警一次，写明是哪个文件、哪一格（没写身份配置的只记一句怎么写）。认了、但有几处桥用不上的，在 `status.identity.notes`：`no-qq`（主人没写 QQ 号）、`many-qq`（写了几个，只认第一个）、`owner.displayName` 和 `companion.name`（名字桥用不上，换成缺省的叫法）。`status.identity.features` 列出开着的功能开关，`status.identity.memSyncedUntil` 是桥用的那一天。
- 起来 20 秒后自查一次：`status.fishHome` 是 `missing` = 找不到她的会话记录 `home.json`（没装 dsh-fish、没打开过它、或者数据目录搬过家）；`status.fishTools.missing` 列着 dsh-fish 名单里缺的工具名（1.4.6 和更早的 dsh-fish 要手填；新版缺省也不放行，打开「插件报上来的工具自动放行」，或者手填）。`status.router.qq` 是 `not-installed` = 没装 dsh-onebot-qq，只用 Telegram 的不用管。
- 说「cordis.patch.yml 里有两条都指着 @mochi-fish/fish-bridge」：补丁里有两条桥，编号不一样，只挂了写着配置的那条（都写了、都没写，就是先来的那条）。留一条，见包的 [README](../../../packages/fish-bridge/README.md#装)。
- 几样要看一眼的：`status.memRecallWords`（Mem 回忆词表读到没有，见[记忆指路](memory-pointers.md#mem-的回忆词表和收窄)）、`status.groups.adminNotOwner`（onebot 标成管理员、桥改判成别人的次数，见[会话与路由](routing.md#信封和作者记号)）、`status.watchUrl`（网址先解析再判）、`status.memeFetch`（收图读本机文件的那一层）。
- **DSH 的兼容检查会悄悄跳过插件**：版本不在包声明的范围里，整个插件不加载，桌面版不报错。表现是：重启 DSH 以后 `local-bridge.status.json` 的启动时间不变、她手上没有 `im_send`。遇到这种情况，先对一下 DSH 和包声明的版本（见[已知局限](../known-limitations.md#兼容检查会悄悄跳过插件)）。

- 要人动手的告警，除了进 DSH 的日志，起 DSH 的终端上也印一份，开头是 `[fish-bridge]`。DSH 0.4 的日志不往终端印，桥别的话在终端上看不到。

## 状态文件

| 文件 | 是什么 | 有聊天原文 |
|---|---|---|
| `status.json` | 状态和计数 | 否 |
| `router.json` | 主会话的路由状态 | 否 |
| `groups.json` | 群近况，每群最近 200 句 | **是** |
| `group-inbox.json` | 群信箱攒着的消息 | **是** |
| `debounce-pending.json` | 防抖攒着、还没送的消息 | **是** |
| `handed.json` | 交给她了、还没答完的那几条的编号，重启后接着答用 | 否 |
| `owner-last.json` | 主人的 QQ 私聊管到哪一条了（时刻和消息编号），起来以后补漏掉的用 | 否 |
| `teach.json` | 教学模式的队列 | **是**（她的话、主人的建议） |
| `qzone-log.jsonl` | QQ 空间写的全量记录 | **是** |
| `claude-say.txt`、`claude-heard.jsonl` | 维护助手渠道的收发 | **是** |
| `context-dump.json` | 上下文清单（每条开头 160 字） | **是** |
| `wake-words.json` | 叫醒的话的上一份 | **是**（她写的） |
| `cards.json` | 转到 QQ 的卡片编号和消息编号 | 否 |
| `cards-p4.state.json` | 事项卡的状态 | 否 |
| `fish-notes.json` | 便条读没读过的记号 | 否 |
| `helper.json` | 帮手会话、「她托的事」连着算到哪 | 否 |
| `owner-label.json` | 认出过的主人叫法 | 否 |
| `reach.json`、`night.json`、`after.json` | 主动找主人、夜里、聊完那一下的时间和次数 | 否 |
| `qzone.json` | QQ 空间的次数 | 否 |
| `heard.json` | heard 的计数 | 否 |
| `directory-cache.json` | 时间目录的缓存（只有日期和计数） | 否 |
| `replier.json` | 回复器的运行参数 | 否，但**可能有密钥** |

带聊天原文的那几样，她碰不到，但这台电脑上别的程序读得到；备份、同步状态目录时要知道。

## 开关文件

都在状态目录里。功能开关（身份配置 `bridge.features.*`）关着时，对应的开关文件写什么都不算。

| 文件 | 管什么 | 生效 | 缺省（文件不在时） |
|---|---|---|---|
| `local-bridge.router-off`（空文件） | 停用「一个会话的一生」 | 重启 | 路由开 |
| `local-bridge.debounce.json` | 防抖的 `ms` / `maxMs`；`{"ms":0}` 关 | 每条现读 | 开，10 秒 / 60 秒 |
| `local-bridge.missed.json` | 起来以后补上主人私聊里漏掉的；`{"on":false}` 关 | 每次起来看一次 | 开 |
| `local-bridge.group-switch.json` | 每个群 `all` / `at` / `off`（她自己拨） | 现读 | 每群 `all` |
| `local-bridge.group-name.json` | `on`（有人提到她）、`peek`（热闹时瞄一眼） | 重启 | 都关 |
| `local-bridge.group-inbox.on.json` | 群信箱 | 现读 | 关 |
| `local-bridge.reldate.json` | 相对日期注记，只认 `{"tools":true}` | 每次调用现读 | 关 |
| `local-bridge.directory.json` | 时间目录，`{"on":true}` | 现读 | 关 |
| `local-bridge.offer.json` | 答前递旧话，`{"mode":"dry"}` / `{"mode":"on"}` | 现读 | 关 |
| `local-bridge.cards-p4.json` | 事项卡，`{"on":true}` | 现读 | 关 |
| `local-bridge.model-pin.json` | 开机钉住的模型 | 下次她的会话建出来时 | 不钉 |
| `local-bridge.context-hide.json` | 从她的请求里藏掉的消息 id | 每次请求现读 | 不藏 |
| `local-bridge.context-dump`（空文件） | 下一次请求写一份上下文清单，然后删掉 | 现读 | — |
| `local-bridge.reach-now`（空文件） | 一分钟内试一次主动找主人 | 现读 | — |
| `local-bridge.qzone-probe`（空文件） | 连上 QQ 后试一次 QQ 空间的读动作 | 连上时 | — |
| `local-bridge.replier.json` | 回复器的运行参数 | 现读 | 见[回复器与拆句](replier-and-split.md) |
| `local-bridge.sts.json` | 杀戮尖塔 2 的 Mod 地址 | 现读 | 不接 |

证据账根里另有三个：`gate.json`（门的档位）、`heard-switch.json`（heard 真写）、`off`（证据账停写），见[门与证据账](gate-and-ledger.md)。

开关文件读不懂、多一个键、值的类型不对，一律按「关」或者缺省值，不会因为写错而打开什么。

## 测试副本

只有环境变量 `FISH_BRIDGE_TEST=1` 时，桥把自己当成测试副本：证据账和门的根由测试给，写不进真账。别的情况一律按线上（[ADR 0009](../../adr/0009-state-dir-outside-package.md)）。跑测试时还要把 `DSH_HOME`、`DSH_FISH_HOME`、身份配置指到临时目录。

**不要把线上的状态目录交给测试**：测试会删掉、改写状态目录里的文件。

## 开机钉住她会话的模型（`modelPin`，缺省关）

**做什么**

状态目录有 `local-bridge.model-pin.json`（`{"provider": "…", "model": "…", "reasoningEffort": "…"}`，`reasoningEffort` 可省）、里面还没有 `done` 时：她那条会话这次进程里建出来的那一刻（在她第一步之前），桥用 DSH 的会话控制器把它换成文件里的模型。

- 换模型会顺手改 DSH 的全局缺省模型：桥每次换之前记下原来的，换成了就存回去。
- 头一次试之前把她这会儿的模型写进文件（`from`）；以后再试，只在她还是 `from` 那条时才换。被人换成了别的，记 `superseded`，不再换。
- 换成了（或者本来就是），文件改写成带 `done`、`doneAt`、`how` 的。**只换这一次**，之后在桌面上再换不会被扳回去。
- 拦她最多 30 秒；30 秒还没换好就先放她走，后台再试，前后最多 15 分钟；都不成记 `failed`，下次起来再试。
- 换过去以后，DSH 会在她下一步的消息末尾追加一句「模型换了」的说明，记进她的历史；桥不改它。

**为什么**

有的模型路由每次请求能带的图有上限，超了宿主会把她最老的一批图永久换成占位文字。DSH 关着时改不了会话日志，所以要在 DSH 起来以后、她第一步之前换。

功能开关关着时，一次都不调换模型的接口。

## 维护助手的渠道（`desk`，缺省关）

**做什么**

给维护她的人（或者维护用的 AI）一条和她说话的路：

- 把话写进状态目录的 `local-bridge.claude-say.txt`，几秒内送进她的对话，地址是 `claude:desk`；
- 她 `im_send` 到 `claude:desk` 的话，追加进 `local-bridge.claude-heard.jsonl`；
- 这条路进来的那一轮**不算主人的**：门按「有别人的话」判，她用不了帮手。

**为什么**：改她的环境之前，应该先问她、告诉她为什么。这条路让维护的一方能当面说，而不是只改文件。

## 停用

- 整个停：在 profile 的 `cordis.patch.yml` 里写 `- { id: fish-bridge, disabled: true }`，重启 DSH。不再用了就卸包（`dsh plugin --profile <你的 profile> remove @mochi-fish/fish-bridge`），再删掉补丁里 `id: fish-bridge` 的那几行。之前先写 `{"ms":0}` 进 `local-bridge.debounce.json`，等攒着的话送完。
- 开着教学模式的，先在面板里关掉（见[教学与面板](teach-panel.md)）。
- 状态目录和证据账不会被删，要删自己删。写进 dsh-fish 事件流的 heard 删不掉。

## 对应源码条目

第 14 条（维护助手的渠道）、第 50 条（开机钉住模型）、第 54 条（身份配置）、不编号的状态文件和开关文件。
