# @mochi-fish/fish-ledger

**简体中文** ｜ [English](https://github.com/mochi-fish/fish-sessionless/blob/main/packages/fish-ledger/README_en.md)

给 DSH（DeepSeek Harness）记账、把门的插件。

- **记账**：每天每个模型用了多少，她收到的话、用过的工具、每一轮谁在场，各记一行。只有编号、假名、字数和带盐的哈希，不存原文。
- **把门**：群友、来客、弹幕这些别人说话引起的那几轮，私下的工具（日记、回忆、写文件……）挡下来。你自己说话的那几轮不管。

没有第三方运行时依赖，只用同一个仓库的 `@mochi-fish/ledger-core`、`@mochi-fish/audience` 和 `@mochi-fish/config`，版本钉死。

## 安装

```sh
dsh plugin --profile <你的 profile> add @mochi-fish/fish-ledger
```

桌面版的 profile 叫 `desktop`，要在桌面版完全退出以后，用它自带的那个 `dsh` 装。也可以在 DSH 的「插件 → 添加插件」里填包名。装上重启就在跑。

- 要 Node 22 起，DSH 要 `0.2.1-rc.4` 或 `>=0.2.2-rc.3 <0.5.0`。
- 新发布的版本可能要过一阵，不带版本号的 `add` 才选得到。急用就写全：`add @mochi-fish/fish-ledger@<npm 上的最新版本号>`。
- 装了 `fish-bridge` 的，两个一起升。它们要用同一版受众判定。
- 没有安装脚本。

装上以后什么都不写也行，只是账不记、门不开（见[什么都不配时它做什么](#什么都不配时它做什么)）。要用起来分两步。

**一、写一份身份文件，开门。** 新建一个 JSON，比如 `~/.config/fish/identity.json`：

```json
{
  "schema": 2,
  "owner": { "displayName": "你的称呼", "ids": { "qq": ["你的 QQ 号"] } },
  "ledgerRoot": "~/.dsh-fish-ledger"
}
```

没有 QQ 的，把 `qq` 换成别的渠道，比如 `"telegram": ["你的数字编号"]`。只想记账、没有主人这回事的，写 `"owner": null`。全部写法见 [SCHEMA.md](https://github.com/mochi-fish/fish-sessionless/blob/main/packages/config/SCHEMA.md)。

再打开这个 profile 的 `cordis.patch.yml`，加上：

```yaml
- id: fish-ledger
  config:
    identityFile: '~/.config/fish/identity.json'
```

这个文件在 `<DSH 的数据目录>/profiles/<你的 profile>/` 里。DSH 的数据目录缺省是 `~/.dsh`（Windows 是 `%USERPROFILE%\.dsh`），设过 `DSH_HOME` 的以它为准。文件里原来只有 `[]` 的，用上面这段换掉它。

**二、建账本。** 见下一节。不想记账可以跳过，门照样开。

## 建账本

只在第一次用时做。以前记过账的，把原来那个目录整个搬回来，别重建：换了 `salt`，旧账就认不出是谁的了。

DSH 停着的时候跑一次：

```sh
dsh plugin --profile <你的 profile> exec fish-ledger-init "身份文件的绝对路径"
```

它在身份文件的 `ledgerRoot` 建一本新账，里面两个文件：`salt` 和 `meta.json`。备份好，别贴出去。目标目录已经在了（哪怕是空的），它就停下，什么都不动。建不成会说是哪里不对。

在 profile 目录里用 `npx fish-ledger-init "…"`，或者直接跑 `node_modules/.bin/fish-ledger-init "…"`，也一样。有仓库源码的可以在仓库根目录跑 `node tools/init-ledger.mjs "…"`。

- 主人没有 QQ 也能建。以后才加上 QQ 的，换一个新的 `ledgerRoot` 另建一本，旧的留着。
- 时区照建账本那台机器的，写进 `meta.json`。先看一眼系统时区对不对。

## 和别的插件怎么搭

每一样都能不装。

| 装了 | 多出什么 | 要写什么 |
|---|---|---|
| 只有它 | 每天每个模型用了多少，写在账本的 `plugin/usage-daily.json`。DSH 里所有会话都算。门没什么可管的 | 身份文件，建账本 |
| [dsh-fish](https://github.com/mochi-fish/dsh-fish) | 认得哪条会话是她，她那条会话里的话、工具、每一轮谁在场都记账，门也管起来 | 不用。数据目录搬过家也认得 |
| [fish-bridge](https://github.com/mochi-fish/fish-sessionless/tree/main/packages/fish-bridge#readme) | QQ、Telegram 来的话进她的会话，门分得清是谁。两边各判一次，坏了一个还有另一个。账里多出发给模型的清单和她发出去的话，撤回的话她翻不到 | 两边写同一份 `identityFile`，见下面 |
| [trillion-context](https://github.com/mochi-fish/trillion-context) | 账里多出每次请求实际发出去的和提供方报的用量 | 在账本目录里建 `proxy` 目录，里面放一个叫 `enabled` 的空文件。`ledgerRoot` 不是 `~/.dsh-fish-ledger` 的，还要给启动 DSH 的进程设 `FISH_LEDGER_DIR`，和它写同一个目录：压缩代理不读身份文件 |
| [fish-live](https://github.com/mochi-fish/fish-live) | 弹幕引起的那几轮，说话、屏蔽人、下播这些直播工具照用，看直播间情况的 `live_peek` 和日记、回忆、群聊记录都拿不到 | 不用 |
| [fish-subagent](https://github.com/mochi-fish/fish-sessionless/tree/main/packages/fish-subagent#readme) | 你的轮、她自己的轮派出去跑腿的，看的那几样工具照常能用，别的不行。它交回结果的那一轮，算她自己的轮。别人说话引起的轮派不了活；在 `gate.json` 里放开了派活的，派出去的也看不了东西 | 不用 |

**和 fish-bridge 一起装，两边都要写 `identityFile`**，指同一个文件。最省事的是只设一个环境变量 `FISH_IDENTITY_FILE`，两边都认。只写一边会这样：

- 只有桥写了：这个插件的门没开，账也不记它这一半。`fish-bridge` 0.3.0 起，桥会自己把门接着管好；更早的桥见这边说「没开」就跟着放行，群里也能用她私下的工具。
- 只有这个插件写了：桥不知道主人是谁，QQ 上谁的话都按别人的算。

## 她的数据放在哪

门和账本靠她的家目录认哪条会话是她的，次序和 dsh-fish 一样：

1. 插件配置的 `fishHome`。
2. 环境变量 `DSH_FISH_HOME`，用它下面的 `home`。
3. dsh-fish 搬家时记的位置：`DSH_FISH_LOCATION` 指的文件，没设就是 `~/.dsh-fish-location.json`。
4. `~/.dsh-fish/home`。

只有在 dsh-fish 的设置里用 `root` 指到别处时，才要写 `fishHome`。写 `home` 那一层，和 `fish-bridge` 的同名配置写一样的就行；写成数据目录本身也认：

```yaml
- id: fish-ledger
  config:
    identityFile: '~/.config/fish/identity.json'
    fishHome: '~/别处/home'
```

启动时定下来，搬了家要重启 DSH。

## 日志里会说什么

起来以后说一次，前面都带 `[fish-ledger]`：门开没开、为什么，账记到哪、没记是缺什么，身份文件哪里写得不对。装了 dsh-fish，一分钟后还找不到她的家，再说一句；没装的不用管，只在宿主日志里留一句。

之后只在这两件事上各说一次：

- **门自己退了一步。** 你的话和认不清来路的东西挤在同一轮时，门不拦你，而是放松一档：认不清的那几轮只记不挡，群、来客、弹幕照挡。重启以后也还是这样。看过没事，照日志里写的在 `gate.json` 加一行 `rearm`，就收回来了。
- **和桥的受众判定版本不一样。** 把两个一起升。

要你动手的那几句，终端上也会有一份。日志里只有路径和状态，没有号，没有消息。

## 什么都不配时它做什么

没有身份文件，也没设 `FISH_LEDGER_DIR` 时：

- **不写任何文件**，也不建目录。
- **门不挡**，所有工具照常用，不为核对网址去问 DNS。
- **不改工具结果**。
- 日志里说一句「门没开，因为没有身份配置」和怎么补。
- 会看这几个地方，不写：`~/.dsh/local-plugins/fish-ledger/index.mjs`（看自己是不是按路径挂的那份），`~/.dsh-fish-location.json`（读里面的 `root`），她的家目录在不在。

## 环境变量

都可以不设。要设的，在起 DSH 之前设好。

| 变量 | 作用 |
|---|---|
| `FISH_IDENTITY_FILE` | 身份文件在哪。插件配置里写了 `identityFile` 就只认那边的 |
| `FISH_LEDGER_DIR` | 账本目录，要绝对路径。身份文件里也写了 `ledgerRoot` 的，两处要指同一个目录，不然哪边都不记 |
| `DSH_FISH_HOME`、`DSH_FISH_LOCATION` | 见[她的数据放在哪](#她的数据放在哪) |
| `FISH_FACT_DB` | 可选。原话库 `fact.db` 的路径，也可以写成插件配置 `factDb`。写了会多出 `context_search`、`context_query` 两个只读的工具，群里只查得到那个群自己的话。整轮都是主人自己在说时，`context_search` 会多说一句私聊里有没有相关的，不带内容 |
| `FISH_TOMBSTONES_DIR`、`FISH_READERS_DIR` | 撤回记录、读者索引另放的目录，缺省是账本里的 `tombstones/`、`readers/` |
| `FISH_LEDGER_CORE`、`FISH_LEDGER_AUDIENCE`、`FISH_LEDGER_CONFIG` | 指定三个依赖的绝对路径，给测试用 |

原话库里的日子按建库那台机器的时区分，存在库里，写和查都照它。0.3.0 以前建的库是 UTC+9，照旧。

不写身份文件、只设 `FISH_LEDGER_DIR` 也能记账：目录里要有 `salt` 和 `meta.json`。这时门照目录里的 `gate.json` 走，没有这个文件就不挡。

## 写了身份文件以后的细则

- **账本目录**：身份文件写了 `ledgerRoot` 就用它；没写用 `FISH_LEDGER_DIR`；都没有用 `~/.dsh-fish-ledger`（`DSH_HOME` 指到别处，或者设了 `DSH_FISH_HOME`，就没有这个缺省）。和桥用同一个算法，两边落在同一处。
- **门**：缺省就是真挡。`gate.json` 不在、读不懂，账本目录不在、算不出来，都照挡。要改成只记不挡、或者放行某样工具，写 `gate.json`，见[受众和工具的门](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/audience-gate.md)。
- **账**：目录里要有 `salt` 和 `meta.json`，插件自己从不建。运行中补上的，一分钟内自己接上。
- 身份文件读不懂时，门照挡，里面写的 `ledgerRoot` 不算。
- 状态在账本的 `plugin/heartbeat.json`，每分钟更新一次。

## 怎么找到两个依赖

找 `ledger-core` 和 `audience` 的顺序（前一步找到就不往下）：

1. 环境变量 `FISH_LEDGER_CORE` / `FISH_LEDGER_AUDIENCE`：给了就只认它；不是绝对路径就当载不上。
2. 本地插件的旧布局：本文件上一级的 `fish-ledger-core/` 里的 `ledger-core.mjs`、`audience.mjs`。
3. npm 装的包：按 Node 的规则从本文件的位置解析 `@mochi-fish/ledger-core`、`@mochi-fish/audience`。
4. 仓库 `packages/` 布局：本文件上一级的 `ledger-core/ledger-core.mjs`、`audience/audience.mjs`。

`@mochi-fish/config`（写了身份文件才载）照同样的顺序找，只是没有第 2 步，环境变量是 `FISH_LEDGER_CONFIG`。`ledger-core` 认 `0.1.x` 和 `0.2.x`。

载上来的模块还要核版本和导出，对不上就按没有：没有核心时不记账，没有 `audience` 时门不工作（不挡），日志里都会说。

## 从按路径挂的本地插件换成 npm 包

DSH 按条目的 `id` 合并 profile 层和 bundle 层，同一个 `id` 以 profile 层为准。所以 profile 自己的 `cordis.patch.yml` 里已经按路径挂着 `id: fish-ledger` 的话，装了 npm 包也还是跑原来那份。要换，在同一次停机里装包、删掉 profile 里那一行，不要两份同时挂（会记两遍账）。按路径挂的那份自己会用 `~/.dsh-fish-ledger`，npm 装的不会：换过去以后写上身份文件，或者设 `FISH_LEDGER_DIR` 指到原来的账本。

## 职责分层

1. **`P0` 证据账与用量汇总**：监听 `session/event`，在 `setImmediate` 时间片队列（单片 ≤ 10 ms）中把消息、工具结果、轮次闭合与模型用量写成只含编号和带盐 HMAC 哈希的追加账行，并在每分钟心跳中更新 `plugin/heartbeat.json`、`plugin/usage-daily.json` 与 `readers/readers.jsonl` 顶层读者索引。
2. **`P1` 受众工具门**：在 `tools/pre-execute`（最外层 `prepend`）与 `tools/post-execute` 执行受众与参数检查；对加入 `allowTools` 的 `web_fetch` 先经 `node:dns`（或与桥共享的解析器）执行 `resolveUrlPublic` 再放行；支持 `off` / `audit` / `enforce` 三档与 `ownerMisblock` 自动退回。
3. **`0.2.3` 单调撤回墓碑与内生受众过滤**：不看 `gate.json` 的档位（要门配过才做：写了身份文件，或者账本里有 `gate.json`，或者是按路径挂的那份），在 `tools/post-execute` 中对 `her_recall`、`her_diary`、`her_people`、`her_note` 执行两道后置过滤：
   - **单调墓碑遮罩**：所有轮次（含主人私聊与自醒轮）一律剥除命中 `tombstones/*.jsonl`（拒绝读取任何 `backups/` 子路径）的已撤回条目；
   - **内生 `readers <= currentAudience`**：非私密轮逐条核对 `readers/readers.jsonl`，仅保留覆盖当前单一外人聊天受众或显式公开的记录，无可见记录时回退诚实说明而非谎称「没翻到」；`0.2.7` 起在配对结构化 `value.items[].id` 时先核验编号出现在对应行内并兼容 `｜覆盖 N%` 尾栏。
4. **`0.2.7` 可选只读原话检索与快照 SQL（`factDb` / `FISH_FACT_DB`）**：仅当显式配置 `factDb` 或 `FISH_FACT_DB` 时挂接 `context_search`（FTS5 全文/短语检索、`aroundRef` 前后文展开及受众允许的关联便条与判断演进链）与 `context_query`（独立无窗口子进程池上的流式物理受众裁剪只读 `SELECT / WITH` SQL 快照，未知或混合受众严格 Fail-Closed 返回 0 行、零裸号码暴露；显式设 `factLegacyAggregate: true` 时兼容附带 `context_aggregate`）。`fish-ledger` 仍严守「无原文证据账」边界，绝不采集或落盘任何聊天原文。

改动记录见 [CHANGELOG.md](https://github.com/mochi-fish/fish-sessionless/blob/main/packages/fish-ledger/CHANGELOG.md)。

## 测试

```sh
node --test "packages/fish-ledger/test/*.test.mjs"
```

## 许可

MIT，见 [LICENSE](https://github.com/mochi-fish/fish-sessionless/blob/main/packages/fish-ledger/LICENSE)。
