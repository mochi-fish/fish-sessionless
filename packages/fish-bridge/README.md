# @mochi-fish/fish-bridge

**简体中文** ｜ [English](./README_en.md)

要用 Telegram，请安装 [fish-telegram](https://github.com/mochi-fish/fish-sessionless/tree/main/packages/fish-telegram#readme)，然后在 DSH 侧栏的「大肥鱼 → Telegram」里配对。可以只接 Telegram，也可以同时接 QQ。

陪伴体「大肥鱼」用的 DSH 插件：把她在各处收到的话送进**同一条会话**，给每条话标上是谁说的，在她用工具之前替门把一道关，把她说的话按原样发回去，并且在请求发给模型之前做几处必要的改写。

[fish-sessionless](https://github.com/mochi-fish/fish-sessionless) 的别的插件各自单独也能用；要把 QQ、Telegram 上的话送进她这一条会话，就得有它。

> 还在早期：接口、配置和状态文件的格式会变，变了写在 [CHANGELOG.md](./CHANGELOG.md) 里，没有长期不变的承诺。每天自动在几个 DSH 版本上、在 Linux 和 Windows 上把整套装起来跑一遍，用的是假模型。真的 QQ、Telegram 账号不在这个检查里，macOS 没试过。

## 它做什么

| 模块 | 一句话 | 缺省 |
|---|---|---|
| [会话与路由](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/routing.md) | 所有渠道的话进她一条会话；标作者；防抖；没答完的重启后接着答，DSH 没开着时主人私聊里说的补给她；请求期改写 | 开 |
| [群](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/groups.md) | 群里的近况、戳一戳、引用里的图、每个群的开关、撤回、群信箱 | 开（群信箱关） |
| [QQ 适配](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/qq.md) | 表情包发真图、收图、`im_send` 的几种发法、`qq` 操作工具、QQ 空间 | 开（QQ 空间关） |
| [和 dsh-fish 配合](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/with-dsh-fish.md) | 身份段和叫醒段改实话、便条；接了 QQ 时还有主动找主人、夜里那一轮、卡片转到 QQ | 大部分开 |
| [门与证据账](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/gate-and-ledger.md) | 证据账、门的桥这一侧、路径门、网址先解析再判、撤回墓碑、heard | 开，门缺省 `enforce` |
| [记忆指路](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/memory-pointers.md) | `qq_history`、旧话去哪翻、相对日期、时间目录、答前递旧话 | 部分开 |
| [可选活动](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/activities.md) | 我的世界、杀戮尖塔 2、VRChat、豆包画图 | 关 |
| [可选感官](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/senses.md) | 眼耳嘴、屏幕操作、梗百科 | 关 |
| [帮手](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/helper.md) | 电脑上的活交给单独的帮手会话 | 关 |
| [教学与面板](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/teach-panel.md) | 她的话先给主人看，审批面板 | 关 |
| [回复器与拆句](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/replier-and-split.md) | 群聊改写（她要才过）、一段话拆成几条发 | 回复器关，拆句开 |
| [运维开关](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/operations.md) | 状态目录、状态文件、开关文件、停用 | — |

## 要什么

- DSH：`0.2.1-rc.4`，或 `>=0.2.2-rc.5 <0.5.0`，包括 0.3.x 和 0.4.x。不在范围里的，宿主会跳过整个插件。
- Node：桌面版自带，不用管。npm 装的 DSH 看它自己的要求（0.4 要 24.22.3 起的 24，或者 26.13.1 起），桥没有别的要求。
- [dsh-fish](https://github.com/mochi-fish/dsh-fish)：她本体，没有它桥不知道哪条会话是她。1.0 起能用，建议用最新的。装好以后要在它的设置里把桥带来的工具放给她，不然她收得到话、回不了（见下面「和别的插件怎么搭」）。
- 要接 QQ：[dsh-onebot-qq](https://github.com/mario841859784/dsh-onebot) 0.10.0 或更新，还有一个 OneBot v11 的实现。它的平常话格式（`promptStyle: 'plain'`）要 0.11.1 起，桥两种格式都认。不接 QQ 就不用装，桥在日志里记一句就过去了。
  **DSH 0.4 上**：dsh-onebot-qq 最新版（写这一段时是 0.12.1）还没声明支持 0.4。新装时命令行会拒绝，并印出一条写好版本号的 `allow-version` 命令，照着运行一次再 `add`。从 0.3 升到 0.4 的，宿主会不声不响地跳过它，QQ 就没反应，也是同样办。这个组合我们没有完整验过。只用 Telegram 的，装 [fish-telegram](https://github.com/mochi-fish/fish-sessionless/tree/main/packages/fish-telegram#readme) 就行。
- 身份配置（`@mochi-fish/config` 的 schema 2）：告诉桥主人是谁。没有也能起，只是没有主人（见下面「没配置时」）。

更老的 DSH：0.2.2-rc.5 的网页服务不认路由上写的 `auth`，审批面板的接口由桥自己调宿主的 `connection.admit` 认人，放行的规矩一样（见[教学与面板](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/teach-panel.md)）。更早的 0.2.2-rc.x 没验过，想试就先运行 `dsh plugin --profile <你的 profile> allow-version "@mochi-fish/fish-bridge@<版本>" --dsh-version <你的 DSH 版本> --accept-risk` 再 `add`，风险自己担。

可选的（每样对应一个缺省关的功能）：dsh-meme、dsh-memewiki、dsh-doubao-painter、nowledge-mem-deepseek-harness、dsh-computer-use-win、dsh-watch-together、dsh-bili-humanism、压缩代理（[trillion-context](https://github.com/mochi-fish/trillion-context)，billion-context 的陪伴向 fork；原版 billion-context 也能用）。VRChat 还要另外装身体和动作服务器（见下面「身体要另外装」），门要 `@mochi-fish/audience` ≥ 1.4.4。

## 装

1. 装包，然后重启 DSH：

   ```bash
   dsh plugin --profile <你的 profile> add @mochi-fish/fish-bridge
   ```

   桌面版的 profile 叫 `desktop`，在 DSH 的「插件 → 添加插件」里填包名，或者用桌面版自带的那个 `dsh`。npm 装的 DSH 一般叫 `web`。**所有插件要装进同一个 profile**，装在两处的互相看不见。

   装上就在跑，不用再手写一行。只想先装着、不让它跑，在下面那个文件里写 `- { id: fish-bridge, disabled: true }`。

2. 写身份配置（下一节「配置」），再告诉桥它在哪。打开 `<DSH_HOME，缺省 ~/.dsh>/profiles/<你的 profile>/cordis.patch.yml`，加上：

   ```yaml
   - id: fish-bridge
     config:
       identityFile: '~/.config/fish/identity.json'
   - id: fish-ledger          # 装了 fish-ledger 才写这一条，两边指同一份文件
     config:
       identityFile: '~/.config/fish/identity.json'
   ```

   文件里原来只有 `[]` 的，用上面这段换掉它。`config` 是整个换掉，不是一格一格合并：要写别的键（`stateDir`、`fishHome`），和 `identityFile` 写在一起。

3. 重启 DSH，看它起来了没有：状态目录里有 `local-bridge.status.json`，启动时间是刚才（见下面「看它跑没跑」）。

**以前手写过 `- insert:` 那几行的**：编号是 `fish-bridge` 就留着，照样用你写的那份配置。编号写成了别的，就成了两条：桥只挂写了配置的那一条，说一句提醒；把配置挪到 `- id: fish-bridge` 下面，删掉手写的那条，再重启。

审批面板在同一个包里（`exports` 的 `./client`），不用另加。插件装的先后不要紧：桥对 dsh-fish、dsh-onebot-qq 这些都是用到时才去找，找不到，那一样功能就不开，`status` 里记一笔。

### 和别的插件怎么搭

| 装了 | 会怎样 | 要做什么 |
|---|---|---|
| 只有桥和 dsh-fish | 桌面上照常聊。没有渠道接进来时，桥只做请求改写和把门 | 不用 |
| 加 dsh-onebot-qq | QQ 群聊、私聊进同一条会话 | 身份配置里写主人的 QQ 号 |
| 加 fish-telegram | Telegram 进同一条会话，不用 QQ，也不用 QQ 号 | 在它的设置页配对 |
| 加 fish-ledger | 门由两边各判一次，有一边坏了另一边照挡；多一本不含原文的账 | 两边写同一份 `identityFile`。它没写身份配置时自己不挡，桥照挡 |
| 加 fish-subagent | 桥平时藏着 `subagent`、`send_message`、`interrupt_agent`、`list_agents`，它装着就放出来 | 在 dsh-fish 那边也要放给她，见它的 README。只在主人和她自己的那几轮能用，派出去的交回结果的那一轮也算她自己的。也装了 fish-ledger 的，要 0.3.0 或更新；更早的不认得派出去的那条，门真挡时它看不了东西 |
| 加 fish-skills | 同上，放出来的是 `skill` | 同上 |
| 加 fish-live | 弹幕和群聊碰在一起时，按更严的那边算 | 不用 |
| 不用 dsh-fish | 桥不知道哪条会话是她，日志里说一句，不接渠道 | 装 dsh-fish |

桥藏着的别的工具（命令行、后台任务、工作流这些），别的插件报了也不放。**别人说话引起的那几轮，装得再多，她能用的也不会变多。**

**桥带来的工具要你放给她**，不然她收得到话、回不了。到侧栏「大肥鱼 → 插件」的「她能用的工具」打开「插件报上来的工具自动放行」，它缺省是关的。不想打开，或者用的是没有这个开关的版本（1.4.6 和更早），就在那里（1.4.6 和更早的在「设置 → 大肥鱼 → 插件」）加上 `im_send`、`qq_history`、`qqbot_send_file`、`qq_group_switch`，接了 Telegram 再加 `telegram`，开了哪个可选功能再加哪个的工具名。两样都没做，桥起来 20 秒后会在终端和日志里说一次，把要加的名字列出来。`qq`（撤回、踢人这些）桥不替她要，想给就自己写上。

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
| 插件配置 | `cordis.patch.yml` 里 `id: fish-bridge` 那一条的 `config` | 三个键：`identityFile`、`stateDir`、`fishHome` | 重启 DSH |
| 身份配置 | `identityFile` 指的文件（不写就看环境变量 `FISH_IDENTITY_FILE`） | 主人是谁、她是谁、哪些功能**能**开 | 重启 DSH |
| 开关文件 | 状态目录里 | 哪些功能**现在**开着 | 大多每次现读 |

**身份配置里的功能开关决定「能不能开」，开关文件决定「现在开没开」。** 功能开关关着时，开关文件写什么都不算。

### 插件配置

| 键 | 缺省 | 说明 |
|---|---|---|
| `identityFile` | 环境变量 `FISH_IDENTITY_FILE`；都没有 = 没有主人 | 身份配置文件 |
| `stateDir` | `<DSH_HOME>/fish-bridge` | 状态目录。不能在任何 `node_modules` 下面，否则桥不起 |
| `fishHome` | 跟着 dsh-fish 走：环境变量 `DSH_FISH_HOME`，再是搬家时留下的位置文件，再是 `~/.dsh-fish`，后面接 `home` | 她的家目录。只有在 dsh-fish 的插件配置里用 `root` 指到别处时才要写 |

### 身份配置（schema 2）

格式以 [`packages/config/SCHEMA.md`](https://github.com/mochi-fish/fish-sessionless/blob/main/packages/config/SCHEMA.md) 为准。schema 1 的老文件照读（当作没有 `bridge` 段）。下面的号都是编的：

```json
{
  "schema": 2,
  "owner": { "displayName": "主人", "ids": { "qq": ["10001"] } },
  "companion": { "name": "大肥鱼", "ids": { "qq": ["20000"] } },
  "ledgerRoot": "~/.dsh-fish-ledger",
  "bridge": {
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
| `profile` | 不用写：宿主会告诉桥现在是哪个 profile，写了也以宿主说的为准。只有宿主太老、说不出来时才看它，再往后是 `--profile`、`DSH_PROFILE`、`desktop` |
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

主人的号：没有 QQ 就不写 `qq`，写别的渠道的号，比如 `"ids": { "telegram": ["你的数字编号"] }`。这时 QQ 上谁的话都按别人的算，桌面和 Telegram 照常。写了几个 QQ 号的，桥只认第一个，日志里说一句。

主人和她叫什么都行。名字太长（多于 24 个字）、带空格或标点的，桥写给她看的字里换成缺省的叫法（「主人」），别的照用，日志里也说一句。

身份配置的 `proactiveChats` 桥不看：主动找人只找主人的 QQ 私聊（见[和 dsh-fish 配合](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/with-dsh-fish.md#主动找主人夜里那一轮)）。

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

身份配置没写、读不到或者读坏了，桥照样起，按最严的那一边。没写时日志里记一句怎么写；写坏了会告警，说清是哪个文件、哪一格：

| 项 | 行为 |
|---|---|
| 主人 | 没有。QQ 上的来话一律按别人的话算 |
| dsh-onebot-qq 的 `adminUsers` | 单靠它不算主人（见下面「安全模型」）；没有主人时一律按别人的话算 |
| 桌面上直接打字 | 算主人（DSH 自己认过这是 owner） |
| 功能开关 | 全关，工具名藏起来 |
| 门 | `enforce` |
| 证据账 | 缺省的根在就写；不在就不写，门照判 |
| 主动找主人、heard、卡片转 QQ、主人来过、补主人私聊里漏掉的 | 没有主人，永不触发 |
| 防抖 | 开，10 秒 / 60 秒 |
| 群信箱、时间目录、答前递旧话、相对日期注记 | 关 |
| 状态目录 | `<DSH_HOME>/fish-bridge`，在她的路径门里 |

## 看它跑没跑

- 状态目录的 `local-bridge.status.json`：启动时间、各功能的状态和计数，只有计数和词，没有聊天原文。有事件时才落盘。
- 身份配置读得怎么样也在里面：`status.identity.file` 是 `ok`，或者读不了的原因（`no-file`、`not-json`、`invalid`、`no-owner` 等）；认了、但有几处用不上的，写在 `status.identity.notes`（`no-qq`、`many-qq`、`owner.displayName`、`companion.name`）；`status.identity.features` 列出开着的功能开关。
- 起来 20 秒后桥自己查一遍：找不到她的会话记录（`home.json`），`status.fishHome` 是 `missing`；dsh-fish 没打开自动放行（或者太老，没有这个开关）、名单里又没有 `im_send`，`status.fishTools.missing` 列着要加的名字。两样都会说怎么补。
- 要人动手的事（身份配置写坏、找不到 `home.json`、工具没放行、门退了一步、桥挂了两份），日志里记一份，起 DSH 的那个终端上也印一份，开头是 `[fish-bridge]`。DSH 0.4 的日志不往终端印，桥别的话只在日志里。
- **DSH 的兼容检查会悄悄跳过插件。** DSH 的版本不在这个包声明的范围里，整个插件不加载，桌面版不报错。看出来的办法：重启 DSH 以后 `local-bridge.status.json` 的启动时间没变，她手上没有 `im_send`。这时先对一下 DSH 的版本和这个包 `package.json` 里的 `engines`。

## 安全模型

一句话：**不确定是谁的话，就按别人的话算；不确定能不能给，就不给。**

- **作者记号**：每条送进她会话的话都标上是主人的、别人的、还是带着别人话的主人消息。门、帮手、眼耳嘴、游戏里的身体都照它判。
- **QQ 上怎么认主人**：dsh-onebot-qq 把发话人列在 `adminUsers` 里还不够。主人的 QQ 私聊算主人的；别处（群里、别的私聊），这条消息里每一段信封、每一段平常话抬头上的 QQ 号都得是身份配置里的主人号，有一段不是（比如按群合并投递时混进了群友的话）、或者一段都认不出，就按别人的话算。被这样改判的次数在 `status.groups.adminNotOwner`。
- **门**：群和来客那几轮挡能翻旧事、碰本机的工具。开关读不到按 `enforce`；放行表缺省只有 `acp_status`。主判在 fish-ledger，桥兜底：fish-ledger 没装、没开、出了错，都由桥自己判。误挡了主人的一轮时，门会自动退一步（认不清的那几轮只记不挡，群、来客、弹幕照挡），告警一次，写着怎么收回来。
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
2. 停 DSH，运行 `dsh plugin --profile <你的 profile> remove @mochi-fish/fish-bridge`，删掉 `cordis.patch.yml` 里 `id: fish-bridge` 的那几行，再起。只想停一阵，留着包，写 `- { id: fish-bridge, disabled: true }`。
3. 状态目录和证据账不会被删。写进 dsh-fish 事件流的 heard 删不掉。

## 测试

测试在仓库里（`packages/fish-bridge/test/`），不进 npm 包。在 `packages/fish-bridge` 下 `npm run build` 再 `npm test`：测的是拼好的 `dist/fish-bridge.mjs`，每个测试文件一个子进程，入口自己带上 `FISH_BRIDGE_TEST=1`，`DSH_HOME`、`DSH_FISH_HOME`、身份配置都指到系统临时目录里新建的目录，跑完删掉。自己另写测试也照这个来。**不要把在用的状态目录交给测试**：测试会删、会改状态目录里的文件。

## 许可

MIT，见 [LICENSE](./LICENSE)。

桥逐字认的上游原文（dsh-fish、dsh-onebot-qq、dsh-meme、dsh-memewiki、dsh-doubao-painter、nowledge-mem-deepseek-harness、dsh-computer-use-win、DSH）和回复器照抄的 mai_replier 模型卡，出处和许可全文见 [THIRD-PARTY-NOTICES](./THIRD-PARTY-NOTICES)。「一段话分几条发」的思路来自 [MaiBot](https://github.com/MaiM-with-u/MaiBot)，代码是自己写的。

本项目与 DeepSeek、DSH 官方没有关系。
