# @mochi-fish/fish-ledger

挂在 DSH（DeepSeek Harness）插件口子上的证据账写者与受众把门插件（版本 `0.2.8`）。没有第三方运行时依赖，只依赖同一仓库的 [`@mochi-fish/ledger-core`](../ledger-core/)、[`@mochi-fish/audience`](../audience/) 与 [`@mochi-fish/config`](../config/)（`dependencies` 里钉了精确版本），启动时动态加载它们（`config` 只在和桥一起装、给了身份配置时才载）。

## 安装

用 DSH 自带的命令行装进某个 profile（`--profile` 必须写；桌面版的 `desktop` profile 要在桌面版完全退出时，用桌面版自带的那份 CLI 装）：

```sh
dsh plugin --profile <名字> add @mochi-fish/fish-ledger
```

也可以在 DSH 的「插件 → 添加插件」里填包名。包里带 `dsh.bundle.patch`（`cordis.patch.yml`），装上以后 profile 里多一行 `id: fish-ledger` 的条目，不写任何配置。

- 需要 Node 22 起。这份源码的 `engines.dsh` 为 `0.2.1-rc.4` 或 `>=0.2.2-rc.3 <0.3.1-0`。已安装的旧包可能仍有较窄的上界，见[插件组合与迁移检查](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/plugin-migration.md)。
- DSH 用 pnpm 装包，新发布的版本可能要过一段「最短发布时长」才会被不带版本号的 `add` 选中；急用就写精确版本（`add @mochi-fish/fish-ledger@0.2.8`）。
- 没有安装脚本。

## 什么都不配时它做什么

npm 装上、没设下面任何一个环境变量、插件配置里也没写 `identityFile` 时：

- **不写任何文件。** 账本根只有两种来路：环境变量 `FISH_LEDGER_DIR`（绝对路径），或者插件文件正好是部署那台机器上按路径挂的 `~/.dsh/local-plugins/fish-ledger/index.mjs`。npm 装的包在 `node_modules` 里，两样都不是，所以没有根：证据账、心跳、用量汇总、读者索引、门的状态文件一个都不写，也不建目录。
- **门不挡。** 没有根时不读 `gate.json`，门按 `off` 算（只在内存里计数），任何工具调用都照常放行，也不为 `url-public` 去问 DNS。
- **不改工具结果。** `her_recall`、`her_diary`、`her_people`、`her_note` 的内生过滤（见下面「职责分层」第 3 条）只在门配过时做；没配过时这四样的结果原样交回，一个字不改。
- **会看的路径**：`~/.dsh/local-plugins/fish-ledger/index.mjs` 的真实路径（判断自己是不是部署那份，文件不在也没关系），以及 `~/.dsh-fish/home`（或 `DSH_FISH_HOME` 下的 `home`）的真实路径（认「这是不是陪伴体自己的会话」）。都只是取路径，不读内容、不写。

所以陌生人装上以后，它只是挂着、数数；想让它真的记账、把门，要按下面「配置」自己准备账本根，或者按「和桥一起装」给身份配置。

## 配置

只有第一次安装且没有旧账本时，可以按[第一次建账](../../docs/zh/plugin-migration.md#第一次建账)在仓库根运行建账工具。已有账本必须连同原盐和元数据一起迁移。

都是环境变量，在起 DSH 之前设好：

| 变量 | 作用 |
|---|---|
| `FISH_LEDGER_DIR` | 账本根（绝对路径；相对路径按没给算）。根要事先建好，放好 `meta.json` 和 `salt`（格式见仓库 `docs/zh/evidence-ledger.md`）；插件从不建根。根下有 `gate.json` 时门按它的档位（`off` / `audit` / `enforce`）走，没有就按 `off`、内生过滤也不做。 |
| `FISH_LEDGER_CORE`、`FISH_LEDGER_AUDIENCE` | 指定 `ledger-core.mjs`、`audience.mjs` 的绝对路径（给了就只认它，见下面的查找顺序）。 |
| `FISH_TOMBSTONES_DIR`、`FISH_READERS_DIR` | 墓碑、读者索引另放的目录（缺省是根下的 `tombstones/`、`readers/`）。 |
| `DSH_FISH_HOME` | 陪伴体的家目录（缺省 `~/.dsh-fish`），用来认她自己的会话。 |
| `FISH_IDENTITY_FILE` | 身份配置（[`@mochi-fish/config`](../config/) 的那份）。给了就进「和桥一起装」的模式，见下一节。 |
| `FISH_LEDGER_CONFIG` | 指定 `@mochi-fish/config` 的 `index.mjs` 的绝对路径（只给测试用；不给就按裸名、再按仓库布局找）。 |
| `FISH_FACT_DB` | 可选：只读本地原话事实库 `fact.db` 的路径（或插件配置 `factDb`，支持绝对路径或 `~/…`）。配了之后额外注册受众隔离的 `context_search` 与 `context_query`（若显式设 `factLegacyAggregate: true` 则兼容注册 `context_aggregate`）；不配时绝不注册也不写任何文件。 |

## 和桥一起装（0.2.5）

桥（`@mochi-fish/fish-bridge`）按身份配置定证据账根，而且一律按线上算。为了让两边落在同一个根、判法一致，插件在下面任一条成立时进「身份配置模式」：

1. 插件配置（profile 的 `cordis.patch.yml` 里 `id: fish-ledger` 那一项的 `config`）写了 `identityFile`：只认它（不是非空字符串就按配错了算）。
2. 没写这一项，而环境变量 `FISH_IDENTITY_FILE` 有值。

两样都没有就是上面「什么都不配」的老样子。身份配置模式里：

- **根**：用 `@mochi-fish/config` 的 `ledgerRootOf`（桥用的同一个函数）：配置写了 `ledgerRoot` 就用它；同时设了 `FISH_LEDGER_DIR` 而且指的不是同一个目录时没有根；只设了 `FISH_LEDGER_DIR` 就用它；都没有用 `<家目录>/.dsh-fish-ledger`（`DSH_HOME` 指到别处、设了 `DSH_FISH_HOME` 时没有缺省根）。身份配置读不出时它写的 `ledgerRoot` 不算，按没写处理。
- **门按线上算**：`gate.json` 不在、读不出，门都按 `enforce`；根不在、算不出根、`@mochi-fish/config` 载不上，门也按 `enforce`（`source` 是 `no-root`）。所以「门配过」成立，内生过滤照做。
- **账**：写进同一个根（根要事先有 `meta.json` 和 `salt`，插件照旧不建根）；没有根就不写。
- 状态里多一项 `identity: { from: 'config' | 'env', state }`（`state` 是 `ok`，或者读不出的原因）；老样子时是 `null`。
- 图名表（`audience` 1.4.3 起只收结构化附件）：桥在它发布的门对象（`Symbol.for('fish-ledger/bridge-gate')`）上放了 `mediaOf` 时，插件归约时交给 `audience`，两边的图名表一致；桥没放就只有消息内容块里的附件。这一条不分模式。

设环境变量最省事：桥和这个插件都认 `FISH_IDENTITY_FILE`。只在桥的插件配置里写 `identityFile` 的话，这个插件看不到，要在它自己那一项里也写一遍。

`gate.json` 的写法、各档的意思见仓库 `docs/zh/audience-gate.md`。

## 怎么找到两个依赖

找 `ledger-core` 和 `audience` 的顺序（前一步找到就不往下）：

1. 环境变量 `FISH_LEDGER_CORE` / `FISH_LEDGER_AUDIENCE`：给了就只认它；不是绝对路径就当载不上。
2. 本地插件的旧布局：本文件上一级的 `fish-ledger-core/` 里的 `ledger-core.mjs`、`audience.mjs`。
3. npm 装的包：按 Node 的规则从本文件的位置解析 `@mochi-fish/ledger-core`、`@mochi-fish/audience`。
4. 仓库 `packages/` 布局：本文件上一级的 `ledger-core/ledger-core.mjs`、`audience/audience.mjs`。

`@mochi-fish/config`（只在身份配置模式里载）照同样的顺序找，只是没有第 2 步，环境变量是 `FISH_LEDGER_CONFIG`。`ledger-core` 认 `0.1.x` 和 `0.2.x`。

载上来的模块还要核版本和导出，对不上就按没有：没有核心时不记账，没有 `audience` 时门不工作（不挡）。

## 从按路径挂的本地插件换成 npm 包

DSH 按条目的 `id` 合并 profile 层和 bundle 层，同一个 `id` 以 profile 层为准。所以 profile 自己的 `cordis.patch.yml` 里已经按路径挂着 `id: fish-ledger` 的话，装了 npm 包也还是跑原来那份。要换，在同一次停机里装包、删掉 profile 里那一行，不要两份同时挂（会记两遍账）。按路径挂的那份认得出自己是部署那份（账本根是 `~/.dsh-fish-ledger`），npm 装的认不出：换过去以后要设 `FISH_LEDGER_DIR` 指到原来的根。

## 职责分层

1. **`P0` 证据账与用量汇总**：监听 `session/event`，在 `setImmediate` 时间片队列（单片 ≤ 10 ms）中把消息、工具结果、轮次闭合与模型用量写成只含编号和带盐 HMAC 哈希的追加账行，并在每分钟心跳中更新 `plugin/heartbeat.json`、`plugin/usage-daily.json` 与 `readers/readers.jsonl` 顶层读者索引。
2. **`P1` 受众工具门**：在 `tools/pre-execute`（最外层 `prepend`）与 `tools/post-execute` 执行受众与参数检查；对加入 `allowTools` 的 `web_fetch` 先经 `node:dns`（或与桥共享的解析器）执行 `resolveUrlPublic` 再放行；支持 `off` / `audit` / `enforce` 三档与 `ownerMisblock` 自动退回。
3. **`0.2.3` 单调撤回墓碑与内生受众过滤**：不看 `gate.json` 的档位（`0.2.4` 起要门配过才做：根是部署那份、根下有 `gate.json`，或者 `0.2.5` 起的身份配置模式），在 `tools/post-execute` 中对 `her_recall`、`her_diary`、`her_people`、`her_note` 执行两道后置过滤：
   - **单调墓碑遮罩**：所有轮次（含主人私聊与自醒轮）一律剥除命中 `tombstones/*.jsonl`（拒绝读取任何 `backups/` 子路径）的已撤回条目；
   - **内生 `readers <= currentAudience`**：非私密轮逐条核对 `readers/readers.jsonl`，仅保留覆盖当前单一外人聊天受众或显式公开的记录，无可见记录时回退诚实说明而非谎称「没翻到」；`0.2.7` 起在配对结构化 `value.items[].id` 时先核验编号出现在对应行内并兼容 `｜覆盖 N%` 尾栏。
4. **`0.2.7` 可选只读原话检索与快照 SQL（`factDb` / `FISH_FACT_DB`）**：仅当显式配置 `factDb` 或 `FISH_FACT_DB` 时挂接 `context_search`（FTS5 全文/短语检索、`aroundRef` 前后文展开及受众允许的关联便条与判断演进链）与 `context_query`（独立无窗口子进程池上的流式物理受众裁剪只读 `SELECT / WITH` SQL 快照，未知或混合受众严格 Fail-Closed 返回 0 行、零裸号码暴露；显式设 `factLegacyAggregate: true` 时兼容附带 `context_aggregate`）。`fish-ledger` 仍严守「无原文证据账」边界，绝不采集或落盘任何聊天原文。

改动记录见 [CHANGELOG.md](CHANGELOG.md)。

## 测试

```sh
node --test "packages/fish-ledger/test/*.test.mjs"
```

## 许可

MIT，见 [LICENSE](LICENSE)。
