# 桥（fish-bridge）

桥是一个 DSH 插件，npm 包名 `@mochi-fish/fish-bridge`，插件 id `fish-bridge`。来话、发话、每一次模型请求都从它这里过：

- 把各个渠道（QQ 私聊、QQ 群、桌面、游戏）进来的话，都送进她住的那一条会话（[ADR 0001](../../adr/0001-one-session-for-life.md)）；
- 给每条来话打信封（哪个渠道、哪个聊天、谁说的），门和证据账都靠这个信封；
- 她用 `im_send` 自己决定回不回、回到哪；
- 在请求发出去之前，按固定的规则改写她那一份请求（去掉不属于她的段落、藏掉没用的工具和假调用）；
- 群和来客那几轮，替插件的门兜底（[受众和工具的门](../audience-gate.md)）。

这一组文档按模块分页，不按源码里的条目编号。每页写：做什么、为什么、开关和缺省、依赖、已知局限。页末列出对应的源码条目，源码按条目编号切成片段（见包里的 `src/manifest.json`）。

装法、配置、没配置时是什么样，见包的 [README](../../../packages/fish-bridge/README.md)。

## 分页

| 页 | 讲什么 | 缺省 |
|---|---|---|
| [会话与路由](routing.md) | 一个会话的一生、信封和作者记号、传入消息防抖、重启后接着答、没开着的时候主人私聊里说的、聊完那一下、主人来过、请求期改写 | 开 |
| [群](groups.md) | 群里的近况、戳一戳和群里的表情包、引用里的图、每个群的开关、撤回、群信箱、平常话格式 | 开（群信箱关） |
| [QQ 适配](qq.md) | 表情包发真图、收图、`im_send` 的几种发法、`qq` 操作工具、QQ 空间读写、两种语言 | 开（QQ 空间、两种语言关） |
| [和 dsh-fish 配合](with-dsh-fish.md) | 去掉通用段和用不上的工具、身份段修正、叫醒段改实话、主动找主人和夜里那一轮、卡片转到主人的 QQ、便条按别人的话算、叫醒的话 | 大部分开 |
| [门与证据账](gate-and-ledger.md) | 证据账、工具的门（桥这一侧）、文件工具的路径门、网址先解析再判、安全堤和撤回墓碑、heard | 开，门缺省 `enforce` |
| [记忆指路](memory-pointers.md) | 翻 QQ 记录、Mem 的回忆词表和收窄、身份段里的记忆指路、相对日期注记、时间目录、答前递旧话 | 指路开，其余关 |
| [可选活动](activities.md) | 我的世界、杀戮尖塔 2、VRChat、豆包画图 | 关 |
| [可选感官](senses.md) | 眼、耳、嘴；屏幕操作插件的截图；梗百科 | 关 |
| [帮手](helper.md) | 电脑上的活交给帮手会话；帮手不装卸插件 | 关 |
| [教学与面板](teach-panel.md) | 教学模式、审批面板、面板的鉴权 | 关 |
| [回复器与拆句](replier-and-split.md) | 群里的话交给回复器改写；QQ 上一段话拆成几条发 | 回复器关、拆句开 |
| [运维开关](operations.md) | 状态目录、状态文件、开关文件、测试副本、开机钉住模型、维护助手的渠道、停用 | 见页内 |

## 三层配置

| 层 | 在哪 | 改了以后 |
|---|---|---|
| 插件配置 | profile 的 `cordis.patch.yml` 里 `id: fish-bridge` 那一条的 `config`：`identityFile`、`stateDir`、`fishHome` 三个键，都可省 | 重启 DSH |
| 身份配置 | 共用的身份配置文件（schema 2）。主人是谁、她是谁、哪些功能**能**开 | 重启 DSH（载入时读一次） |
| 开关文件 | 状态目录里的 `local-bridge.*.json` 等。哪些功能**现在**开着 | 大多每次用到时现读，不用重启；例外在[运维开关](operations.md)里逐个写明 |

**规则：身份配置里的功能开关决定「能不能开」，开关文件决定「现在开没开」。** 功能开关关着时，开关文件写什么都不算。

身份配置读不到、读坏了，按「没有主人」处理（[ADR 0004](../../adr/0004-config-driven-identity.md)）：所有来话都按别人的话算，她专属的功能全关、连工具名一起藏（[ADR 0010](../../adr/0010-companion-features-off-and-hidden.md)），门按 `enforce`。

## 她工作区

很多改写只对「她工作区」里的会话起作用：会话的工作目录在 dsh-fish 的家目录里。别的会话（主人自己开的、维护用的）照旧看到 DSH 原来的样子。

## 功能开关一览

身份配置 `bridge.features` 里的键，全部缺省 `false`：

| 键 | 管什么 | 页 |
|---|---|---|
| `helper` | 帮手会话和 `helper` 工具 | [帮手](helper.md) |
| `sts` | 杀戮尖塔 2 | [可选活动](activities.md) |
| `mc` | 我的世界 | [可选活动](activities.md) |
| `vrc` | VRChat：借主人开着的桌面模式 VRChat；还要 `<DSH_HOME>/vrchat/config.json`、另装的身体和动作服务器，门要 `@mochi-fish/audience` ≥ 1.4.4 | [可选活动 · VRChat](activities.md#vrchatvrc) |
| `doubao` | 豆包画图 | [可选活动](activities.md) |
| `watch` | 眼、耳、嘴 | [可选感官](senses.md) |
| `wincu` | 屏幕操作插件的工具给不给她 | [可选感官](senses.md) |
| `memewikiTrim` | 梗百科的结果去掉插件自带的规则 | [可选感官](senses.md) |
| `teach` | 教学模式和审批面板 | [教学与面板](teach-panel.md) |
| `replier` | 回复器 | [回复器与拆句](replier-and-split.md) |
| `qzoneRead` | QQ 空间读 | [QQ 适配](qq.md) |
| `qzoneWrite` | QQ 空间写 | [QQ 适配](qq.md) |
| `bilingual` | `im_send` 要两种语言的写法 | [QQ 适配](qq.md) |
| `biliHumanismOnly` | B 站只走 bili-humanism | [和 dsh-fish 配合](with-dsh-fish.md) |
| `wakeWords` | 叫醒时最后那段她自己能改 | [和 dsh-fish 配合](with-dsh-fish.md) |
| `changeLog` | 系统提示里指向她家目录「改动记录」的话 | [和 dsh-fish 配合](with-dsh-fish.md) |
| `life` | 「以前的日子」那一段指路 | [和 dsh-fish 配合](with-dsh-fish.md) |
| `heMark` | 旧群记录里主人记号的老写法说明 | [群](groups.md) |
| `memNarrow` | Mem 的工具只对她收窄 | [记忆指路](memory-pointers.md) |
| `shadowCompare` | 按受众拼请求的影子比对 | [门与证据账](gate-and-ledger.md) |
| `modelPin` | 开机钉住她会话的模型 | [运维开关](operations.md) |
| `desk` | 维护助手的渠道 | [运维开关](operations.md) |
| `dnsLimit` | 判网址时的域名解析限流 | [门与证据账](gate-and-ledger.md#网址先解析再判) |
| `memeProbe` | 定时自查收表情包时读本机图的那一层 | [QQ 适配](qq.md#收图) |
| `knowFirstDrop` | 身份段「你认识的…」里去掉「第一次说话」那一行 | [和 dsh-fish 配合](with-dsh-fish.md#身份段的修正) |

关着的功能：不注册工具、不起定时器、不挂接口，对应的工具名在她那边也藏起来。`dnsLimit`、`memeProbe`、`knowFirstDrop` 不是她专属的功能，是部署上的取舍，不涉及工具。

身份配置的 `bridge` 段只认约定的键（见包的 README），多写一个整份就算不对，按没有主人处理。

## 相关的决定记录

- [0001 她只住一条会话](../../adr/0001-one-session-for-life.md)
- [0003 群和来客那几轮，工具的门失败即关](../../adr/0003-fail-closed-audience-gate.md)
- [0004 身份走配置，读不到就当没有主人](../../adr/0004-config-driven-identity.md)
- [0005 请求期贴的字冻结不改](../../adr/0005-frozen-request-time-labels.md)
- [0007 heard 的写入失败即关](../../adr/0007-heard-writes-fail-closed.md)
- [0009 状态目录不在包里；只有显式的环境变量才算测试副本](../../adr/0009-state-dir-outside-package.md)
- [0010 她专属的功能缺省关，连工具名一起藏](../../adr/0010-companion-features-off-and-hidden.md)
- [0011 传入消息先攒一会儿再送](../../adr/0011-inbound-debounce.md)
- [0012 撤回墓碑只增不减](../../adr/0012-monotonic-tombstones.md)
- [0013 网址先解析再判](../../adr/0013-resolve-urls-before-judging.md)
- [0014 桥的源是片段，发的是单文件](../../adr/0014-bridge-source-as-slices.md)

已知局限见[已知局限](../known-limitations.md#桥)。
