# @mochi-fish/fish-bridge

**简体中文** ｜ [English](./README_en.md)

要用 Telegram，请安装 [fish-telegram](https://github.com/mochi-fish/fish-sessionless/tree/main/packages/fish-telegram#readme)，然后在 DSH 设置里配对。可以只接 Telegram，也可以同时接 QQ。

陪伴体「大肥鱼」用的 DSH 插件：把她在各处收到的话送进**同一条会话**，给每条话标上是谁说的，在她用工具之前替门把一道关，把她说的话按原样发回去，并且在请求发给模型之前做几处必要的改写。

[fish-sessionless](https://github.com/mochi-fish/fish-sessionless) 的其它包（身份配置、证据账、受众判定、门的插件）单独装都拼不成能聊天的系统，缺的就是这一块。

> **状态：早期（0.2.x）。** 接口、配置和状态文件的格式都还会变，没有版本承诺。改动记录见 [CHANGELOG.md](./CHANGELOG.md)。

## 它做什么

| 模块 | 一句话 | 缺省 |
|---|---|---|
| [会话与路由](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/routing.md) | 所有渠道的话进她一条会话；标作者；防抖；请求期改写 | 开 |
| [群](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/groups.md) | 群里的近况、戳一戳、引用里的图、每个群的开关、撤回、群信箱 | 开（群信箱关） |
| [QQ 适配](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/qq.md) | 表情包发真图、收图、`im_send` 的几种发法、`qq` 操作工具、QQ 空间 | 开（QQ 空间关） |
| [和 dsh-fish 配合](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/with-dsh-fish.md) | 身份段和叫醒段改实话、主动找主人、夜里那一轮、卡片、便条 | 大部分开 |
| [门与证据账](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/gate-and-ledger.md) | 证据账、门的桥这一侧、路径门、网址先解析再判、撤回墓碑、heard | 开，门缺省 `enforce` |
| [记忆指路](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/memory-pointers.md) | `qq_history`、旧话去哪翻、相对日期、时间目录、答前递旧话 | 部分开 |
| [可选活动](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/activities.md) | 我的世界、杀戮尖塔 2、VRChat、豆包画图 | 关 |
| [可选感官](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/senses.md) | 眼耳嘴、屏幕操作、梗百科 | 关 |
| [帮手](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/helper.md) | 电脑上的活交给单独的帮手会话 | 关 |
| [教学与面板](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/teach-panel.md) | 她的话先给主人看，审批面板 | 关 |
| [回复器与拆句](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/replier-and-split.md) | 群聊改写（她要才过）、一段话拆成几条发 | 回复器关，拆句开 |
| [运维开关](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/operations.md) | 状态目录、状态文件、开关文件、停用 | — |

## 要什么

- Node.js 22 或更新。
- 这份源码的 DSH 范围是 `0.2.1-rc.4` 或 `>=0.2.2-rc.5 <0.3.1-0`，覆盖 0.3.0 的 alpha、rc 和正式版。已安装的旧包可能仍有较窄的上界。用实际的 Harness 版本做[安装与迁移检查](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/plugin-migration.md)。
  0.2.2-rc.5 的网页服务不认路由上写的 `auth`，也不把认出来的 peer 交给接口：审批面板的接口这时由桥自己调宿主的 `connection.admit` 认（rc.5 就有），放行的规矩和 alpha 上一样（见[教学与面板](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/teach-panel.md)）。
  rc.5 上验过：真的 rc.5 CLI 按 `engines.dsh` 放行安装；桥能加载、钩子都触发、门的自检过、能跑完一轮（[#1](https://github.com/mochi-fish/fish-sessionless/issues/1)）；面板的接口不带凭据回 401，带主人的浏览器凭据回 200，带着凭据但 Origin 是别处的回 403。
  更早的 0.2.2-rc.x 没验过，想试：`dsh plugin --profile <名字> allow-version "@mochi-fish/fish-bridge@<版本>" --dsh-version <你的 DSH 版本> --accept-risk` 以后再 `add`，自担风险。
- [dsh-fish](https://github.com/mochi-fish/dsh-fish) 1.0 或更新：她本体。桥认它的段名、叫醒行、工具说明，读它的几份内部模块。
- [dsh-onebot-qq](https://github.com/mario841859784/dsh-onebot) 0.10.0 或更新：要接 QQ 就要它，还有一个 OneBot v11 的实现。桥要靠它给每条 QQ 消息套的信封（`<user_message …>`）分出说话的人自己的字。它的平常话格式（`promptStyle: 'plain'`）要 0.11.1 起，桥两种格式都认。
- 共用身份配置（`@mochi-fish/config` 的 schema 2）：告诉桥主人是谁。没有也能起，只是没有主人（见下面「没配置时」）。
- 门的主判在另一个 DSH 插件 [`@mochi-fish/fish-ledger`](https://github.com/mochi-fish/fish-sessionless/tree/main/packages/fish-ledger)；桥是同一张表的兜底。两样都装。

可选的（每样对应一个缺省关的功能）：dsh-meme、dsh-memewiki、dsh-doubao-painter、nowledge-mem-deepseek-harness、dsh-computer-use-win、dsh-watch-together、dsh-bili-humanism、压缩代理（[trillion-context](https://github.com/mochi-fish/trillion-context)，billion-context 的陪伴向 fork；原版 billion-context 也能用）。VRChat 还要另外装身体和动作服务器（见下面「身体要另外装」），门要 `@mochi-fish/audience` ≥ 1.4.4。

## 装

DSH 停着的时候做。

1. 装包：

   ```bash
   dsh plugin --profile desktop add @mochi-fish/fish-bridge
   ```

2. 在 profile 的 `cordis.patch.yml` 里手加一行 insert（这个包**不会**自己加：桥会改她会话的系统提示、每次请求的历史和发出去的消息，装上就生效太重）：

   ```yaml
   - insert:
       - id: fish-bridge
         name: '@mochi-fish/fish-bridge'
         config:
           identityFile: '~/.config/fish/identity.json'
           # stateDir: '~/.dsh/fish-bridge'
           # fishHome: '~/.dsh-fish/home'
   ```

   审批面板在同一个包里（`exports` 的 `./client`），这一行就带上了，不用另加。

3. 写身份配置（下一节），起 DSH。

4. 看它起来了没有：状态目录里有 `local-bridge.status.json`，启动时间是刚才（见下面「看它跑没跑」）。

插件之间的加载顺序不能声明。桥对 dsh-fish、dsh-onebot-qq 这些都是晚绑定：用到时才去找，找不到那一样功能就不开，`status` 里记一笔。

### 身体要另外装（只有 VRChat 用得上）

fish-bridge 不带「身体」，也不带动作服务器。要让大肥鱼在 VRChat 里动起来，要另外装两样：

1. **动作服务器**：按文字生成动作的服务，走 WebSocket，缺省 `ws://127.0.0.1:8765`。可以自己先开着，也可以在配置的 `motionServer.start` / `stop` 里写怎么开、怎么关；桥只关自己开的那个。桥不连它，只看它的端口开没开。
2. **身体**：一个单独的进程，连动作服务器，把生成的动作和头顶的字用 OSC 发给 VRChat（`oscIn`，缺省 9000）。

把起身体的命令写进 `<DSH_HOME>/vrchat/config.json` 的 `body`（一串字，第一个是程序；别的键见[可选活动 · VRChat](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/activities.md#vrchatvrc)）。没写 `body`，`join` 会拒绝并说缺的是这一项。

桥起身体时，在 `body` 后面追加这几个参数：

```
<body…> --server <motionServer.url> --osc-port <oscIn> --listen-port 0 --loco 0|1 [--allow-9000]
```

`oscIn` 是 9000 时才带 `--allow-9000`。`--listen-port 0` 的意思是不听 VRChat 发回来的 OSC，免得抢掉主人别的 OSC 工具的包。环境变量里多一个 `PYTHONIOENCODING=utf-8`。

桥和身体之间用 stdin / stdout 通信，一行一个 JSON；身体的 stderr 追加进 `<DSH_HOME>/vrchat/body.log`。

桥 → 身体（`op`）：

- `{"op":"do","motion":"waves with the right hand","once":false,"seconds":0}`：做一个动作。`once` 做一次，`seconds` 做几秒（0.5–600）；`once` 是 false、`seconds` 是 0 时一直做，直到下一个 op。
- `{"op":"steps","steps":["…","…"],"seconds_each":4}`：2–8 句按顺序做。她没给秒数时没有 `seconds_each`。
- `{"op":"stop"}`：回到站着，身体还由这里驱动。
- `{"op":"free"}`：交还给游戏：停下生成，`/avatar/parameters/FBT/Enable` 关掉，移动输入归零。
- `{"op":"chatbox","id":1,"text":"…","gap":3.5}`：头顶聊天框。`id` 递增；`text` 桥已经拆好（144 个 UTF-16 单位、9 行以内）；发完等 `gap` 秒（2–15）再发下一条。
- `{"op":"typing","on":true}`：头顶的「正在输入」。
- `{"op":"quit"}`：交还身体，回一句 `bye`，然后退出。3 秒还没退，桥就结束这个进程、自己交还。

身体 → 桥（`ev`），桥认这几样：

- `{"ev":"ready"}`：起来了。没报过 `ready` 就退出的，桥算起不来，不接了。
- `{"ev":"server","up":true|false}`：和动作服务器连没连上。`do` 要它是 true。
- `{"ev":"doing",…}`：现在在做什么。字段有 `motion`、`once`、`seconds`、`steps`、`stopped`；交还时是 `free:true`，交还的原因放在 `reason`（`server`：动作服务器断了；`stall`：动作服务器几秒没动静）。
- `{"ev":"error","message":"…"}`：只记进 `status.vrc.lastError`，不转给她。
- `{"ev":"bye"}`：交还完了，要退了。

别的 `ev` 和不是 JSON 的行，桥不管。

身体自己要守的：

- stdin 断了（桥没了）就交还身体、退出。
- 有自己的看门狗：动作没有新帧时把移动输入归零，再久一点就交还给游戏。

桥这边也兜底：

- 身体没说 `bye` 就没了，桥自己往 `127.0.0.1:<oscIn>` 发 UDP：`FBT/Enable` 关、移动和转向输入归零、「正在输入」关。
- 起来过的身体退了就重起；一分钟里退了两次就不接了。

参考实现另外发布：[mochi-fish/vrc-body](https://github.com/mochi-fish/vrc-body)（AGPL-3.0-only）。

## 配置

分三层：

| 层 | 在哪 | 管什么 | 改了什么时候生效 |
|---|---|---|---|
| 插件配置 | `cordis.patch.yml` 那一行的 `config` | 三个键：`identityFile`、`stateDir`、`fishHome` | 重启 DSH |
| 身份配置 | `identityFile` 指的文件（不写就看环境变量 `FISH_IDENTITY_FILE`） | 主人是谁、她是谁、哪些功能**能**开 | 重启 DSH |
| 开关文件 | 状态目录里 | 哪些功能**现在**开着 | 大多每次现读 |

**身份配置里的功能开关决定「能不能开」，开关文件决定「现在开没开」。** 功能开关关着时，开关文件写什么都不算。

### 插件配置

| 键 | 缺省 | 说明 |
|---|---|---|
| `identityFile` | 环境变量 `FISH_IDENTITY_FILE`；都没有 = 没有主人 | 身份配置文件 |
| `stateDir` | `<DSH_HOME>/fish-bridge` | 状态目录。不能在任何 `node_modules` 下面，否则桥不起 |
| `fishHome` | 照 dsh-fish 的缺省 | 她的家目录 |

### 身份配置（schema 2）

格式以 [`packages/config/SCHEMA.md`](https://github.com/mochi-fish/fish-sessionless/blob/main/packages/config/SCHEMA.md) 为准。schema 1 的老文件照读（当作没有 `bridge` 段）。下面的号都是编的：

```json
{
  "schema": 2,
  "owner": { "displayName": "主人", "ids": { "qq": ["10001"] } },
  "companion": { "name": "大肥鱼", "ids": { "qq": ["20000"] } },
  "ledgerRoot": "~/.dsh-fish-ledger",
  "bridge": {
    "profile": "desktop",
    "ownerLabel": { "fallback": "主人" },
    "groups": { "example": "30000" },
    "privacy": { "blockBridgeDir": true },
    "privateDirs": ["~/recorder-archive"],
    "features": { "helper": false, "teach": false }
  }
}
```

`bridge` 段的键：

| 键 | 说明 |
|---|---|
| `profile` | DSH 的 profile 名；不写照 `--profile`、`DSH_PROFILE`、`desktop` 的顺序 |
| `ownerLabel.fallback` | 她还没认出怎么叫主人时用的叫法，缺省「主人」 |
| `ownerLabel.fullName` | 审批面板上「X 觉得这样表达更好」那一句里的名字 |
| `ownerLabel.marks`、`ownerLabel.shownLike` | 群里有人冒充主人记号时要认的写法 |
| `groups.nameTrigger` | 「有人提到她」的正则串，最多 400 字 |
| `groups.example` | 工具说明里举例用的群号（`qq:group:<号>`）；不写用一个编的号 |
| `groups.allow` | 群号的数组。**桥不按它挡群**，只用来核对 `example`：写了 `allow`，`example` 就得是其中一个。哪些群收、哪些不收，在 dsh-onebot-qq 那边配 |
| `helper.model` | 帮手用的模型（`provider`、`model`）；不写不换 |
| `replier` | 回复器的 `name`、`nicknames`、`persona`、`baseUrl`；没有 `baseUrl` = 回复器不开 |
| `privacy.blockBridgeDir` | 状态目录进她的路径门，缺省 `true` |
| `privateDirs` | 另外不让她的文件工具碰的目录（绝对路径或 `~/` 开头） |
| `memSyncedUntil` | `"YYYY-MM-DD"`：Mem 里的对话原文存到哪天为止，身份段的 Mem 那句照它写；不写就不带日期 |
| `features.*` | 功能开关，全部缺省 `false`（下面） |

`bridge` 段只认上面这些键，多写一个（哪怕是拼错）整份身份配置就算不对，按没有主人处理。

主人的号：QQ 上只认**正好一个**，多于一个按没有主人。身份配置的 `proactiveChats` 桥不看：主动找人只找主人的 QQ 私聊（见[和 dsh-fish 配合](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/with-dsh-fish.md#主动找主人夜里那一轮)）。

### 功能开关（全部缺省关）

| 键 | 管什么 |
|---|---|
| `helper` | 帮手会话和 `helper` 工具 |
| `sts` / `mc` / `vrc` / `doubao` | 杀戮尖塔 2 / 我的世界 / VRChat / 豆包画图 |
| `watch` / `wincu` | 眼耳嘴 / 屏幕操作插件的工具给不给她 |
| `memewikiTrim` | 梗百科的结果去掉插件自带的规则 |
| `teach` | 教学模式和审批面板 |
| `replier` | 回复器 |
| `qzoneRead` / `qzoneWrite` | QQ 空间读 / 写 |
| `bilingual` | `im_send` 要两种语言的写法 |
| `biliHumanismOnly` | B 站只走 bili-humanism |
| `wakeWords` | 叫醒时最后那段她自己能改 |
| `changeLog` / `life` | 系统提示里指向她家目录「改动记录」「以前的日子」的话 |
| `heMark` | 旧群记录里主人记号的老写法说明 |
| `memNarrow` | Mem 的工具只对她收窄 |
| `shadowCompare` | 按受众拼请求的影子比对 |
| `modelPin` | 开机钉住她会话的模型 |
| `desk` | 维护助手的渠道 |
| `dnsLimit` | 判网址时的域名解析限流：同时最多问 3 个名字、同一个名字合并着问，A / AAAA 有一种答得慢时不干等 |
| `memeProbe` | 每 10 分钟自查一次收表情包时读本机图的那一层还在不在，结果在 `status.memeFetch` |
| `knowFirstDrop` | 身份段「你认识的…」里去掉「第一次说话」那一行 |

关着的功能：不注册工具、不起定时器、不挂接口，对应的工具名在她那边也藏起来（[ADR 0010](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/adr/0010-companion-features-off-and-hidden.md)）。`dnsLimit`、`memeProbe`、`knowFirstDrop` 不是她专属的功能，是部署上的取舍，不涉及工具。每样开之前先读它那一页的「为什么缺省关」。

### 开关文件

在状态目录里，每个文件管什么、什么时候生效，见[运维开关](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/operations.md#开关文件)。写坏了一律按关或者缺省值。

## 没配置时

身份配置没写、读不到或者读坏了，桥照样起，按最严的那一边：

| 项 | 行为 |
|---|---|
| 主人 | 没有。QQ 上的来话一律按别人的话算 |
| dsh-onebot-qq 的 `adminUsers` | 单靠它不算主人（见下面「安全模型」）；没有主人时一律按别人的话算 |
| 桌面上直接打字 | 算主人（DSH 自己认过这是 owner） |
| 功能开关 | 全关，工具名藏起来 |
| 门 | `enforce` |
| 证据账 | 缺省的根在就写；不在就不写，门照判 |
| 主动找主人、heard、卡片转 QQ、主人来过 | 没有主人，永不触发 |
| 防抖 | 开，10 秒 / 60 秒 |
| 群信箱、时间目录、答前递旧话、相对日期注记 | 关 |
| 状态目录 | `<DSH_HOME>/fish-bridge`，在她的路径门里 |

## 看它跑没跑

- 状态目录的 `local-bridge.status.json`：启动时间、各功能的状态和计数，只有计数和词，没有聊天原文。有事件时才落盘。
- 身份配置读得怎么样也在里面：`status.identity.file` 是 `ok`，或者读不了的原因（`no-file`、`not-json`、`invalid`、`no-owner`、`owner-qq` 等）；`status.identity.features` 列出开着的功能开关。
- **DSH 的兼容检查会悄悄跳过插件。** DSH 的版本不在这个包声明的范围里，整个插件不加载，桌面版不报错。看出来的办法：重启 DSH 以后 `local-bridge.status.json` 的启动时间没变，她手上没有 `im_send`。这时先对一下 DSH 的版本和这个包 `package.json` 里的 `engines`。

## 安全模型

一句话：**不确定是谁的话，就按别人的话算；不确定能不能给，就不给。**

- **作者记号**：每条送进她会话的话都标上是主人的、别人的、还是带着别人话的主人消息。门、帮手、眼耳嘴、游戏里的身体都照它判。
- **QQ 上怎么认主人**：dsh-onebot-qq 把发话人列在 `adminUsers` 里还不够。主人的 QQ 私聊算主人的；别处（群里、别的私聊），这条消息里每一段信封、每一段平常话抬头上的 QQ 号都得是身份配置里的主人号，有一段不是（比如按群合并投递时混进了群友的话）、或者一段都认不出，就按别人的话算。被这样改判的次数在 `status.groups.adminNotOwner`。
- **门**：群和来客那几轮挡能翻旧事、碰本机的工具。开关读不到按 `enforce`；放行表缺省只有 `acp_status`。主判在 fish-ledger，桥兜底。
- **证据账**：只记指针、编号和带盐的哈希，不记原文，放在她的工具碰不到的地方。
- **路径门**：她的文件工具碰不到证据账、桥的状态目录、身份副本和 `privateDirs`。
- **网址先解析再判**：取网页、收表情包只放公网主机。
- **撤回墓碑**：撤回的话之后谁都看不到，墓碑只增不减。
- **专属功能缺省关、工具名一起藏**。

逐项的做法和局限见[门与证据账](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/gate-and-ledger.md)、[受众和工具的门](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/audience-gate.md)、[已知局限](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/known-limitations.md)。安全问题请按 [SECURITY.md](https://github.com/mochi-fish/fish-sessionless/blob/main/SECURITY.md) 私下报告。

**状态目录里有聊天原文**（群近况、防抖攒着的、教学队列等）。她碰不到，这台电脑上别的程序读得到；备份和同步时当聊天记录对待。

## 升级上游插件之前

桥逐字认 dsh-fish、dsh-onebot-qq、dsh-meme、dsh-memewiki、dsh-doubao-painter 的一些原文。上游改一个字，桥那一处就静悄悄地不生效。升它们之前，拿解开的新包跑一遍仓库里的 `packages/fish-bridge/tools/anchor-check.mjs`（参数见它开头的说明），退 0 再升。这个工具在仓库里，不在 npm 包里。

## 停用

1. 先把状态目录里的 `local-bridge.debounce.json` 写成 `{"ms":0}`，等攒着的话送完；开着教学模式的，先在面板里关掉。
2. 停 DSH，删掉 `cordis.patch.yml` 里 `id: fish-bridge` 那一行，再起。
3. 状态目录和证据账不会被删。写进 dsh-fish 事件流的 heard 删不掉。

## 测试

测试在仓库里（`packages/fish-bridge/test/`），不进 npm 包。在 `packages/fish-bridge` 下 `npm run build` 再 `npm test`：测的是拼好的 `dist/fish-bridge.mjs`，每个测试文件一个子进程，入口自己带上 `FISH_BRIDGE_TEST=1`，`DSH_HOME`、`DSH_FISH_HOME`、身份配置都指到系统临时目录里新建的目录，跑完删掉。自己另写测试也照这个来。**不要把在用的状态目录交给测试**：测试会删、会改状态目录里的文件。

## 许可

MIT，见 [LICENSE](./LICENSE)。

桥逐字认的上游原文（dsh-fish、dsh-onebot-qq、dsh-meme、dsh-memewiki、dsh-doubao-painter、nowledge-mem-deepseek-harness、dsh-computer-use-win、DSH）和回复器照抄的 mai_replier 模型卡，出处和许可全文见 [THIRD-PARTY-NOTICES](./THIRD-PARTY-NOTICES)。「一段话分几条发」的思路来自 [MaiBot](https://github.com/MaiM-with-u/MaiBot)，代码是自己写的。

本项目与 DeepSeek、DSH 官方没有关系。
