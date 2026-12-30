# 改动记录

## 0.3.1

- **主人在群里让她翻旧话，私聊里也有相关的，她会知道。** `context_search` 照旧只列这个群自己的话，末尾多一句「私聊里也有相关的，这里不列」，不说有几条、是什么。她可以答「私聊跟你说」。群友因此会知道你们私下聊过这件事。
- 只有这一轮从头到尾都是主人自己的话才说。群友、来客、弹幕插了一句的，主人引用了群友的话、转发了聊天记录的，叫她之前群里刚聊过、那几句一起带进来的，都不说，免得有人靠提问试出私聊里聊过什么。Telegram 的群里一律不说。
- 问的每个字（虚词、问法除外）都在私聊的同一句里才说。问「小林的生日」，私聊里只聊过你自己的生日，就不说。换了说法的也认不出来，会漏。`context_query`、`context_aggregate` 不说。
- `context_search` 可以直接用一整句话问，写了「主人」「我」或者群友的昵称，就先给这个人说的。
- 用 `ledger-core` 0.2.7。

## 0.3.0

和 `@mochi-fish/fish-bridge` 0.3.0 一起升。两边要用同一版受众判定，只升一边的话，有些该放的会被挡。

- **搬过家的 dsh-fish 认得了。** 按 `DSH_FISH_HOME`、搬家时记的 `~/.dsh-fish-location.json`、`~/.dsh-fish` 的次序找。以前搬过家以后，它认不出她的会话，门一声不吭地不管了。dsh-fish 用 `root` 指到别处的，在插件配置里写 `fishHome`。
- **数据目录是个链接也认得了**，比如挪到别的盘再链回来的。以前宿主记的是真地址，和链接对不上，门不管、账也不记。
- **没有 QQ 也能建账本。** 主人只有 Telegram，或者写明没有主人，都行。
- **建账本的命令随包发。** `dsh plugin --profile <你的 profile> exec fish-ledger-init "身份文件的绝对路径"`，不用再下载仓库。哪里不对分开说。已有的目录照旧不碰。
- **日志里会说话了。** 起来以后说一次门开没开、账记到哪；没开的说缺什么、怎么补。没写身份配置时会说清「门没开，因为没有身份配置」。门自己退了一步、和桥的受众判定版本不一样，也各说一次。要你动手的那几句，终端上也看得到。没装 dsh-fish 的，本来就没有她的家，这一句只进宿主日志，不上终端；装了却找不到的才上。只写路径和状态，不写号和消息。
- **直播弹幕认得了**（`fish-live`）。门退过一步以后也照挡。直播用的工具（`live_say` 这些）在弹幕那几轮能用，不用再往 `gate.json` 的 `allowTools` 里加，加着的建议删掉。
- 主人改一次审批方式、用一次 `/技能名`，那一轮不再算认不清是谁。
- **她派出去跑腿的看得了东西了**（`fish-subagent`）。以前门真挡时，跑腿的连 `read` 都用不了，交回来是空的。现在主人的轮、她自己的轮派出去的，照她自己的话算，只放看的那几样工具。按派的那一刻算，不看 `gate.json`：群友的轮就算放开了派活，派出去的照旧挡。
- **跑腿的交回来的结果，也照她自己的话算。** 那一轮她照常翻日记、记便条、接着派活。要它从派出去到交回来，听到的每一句都是她自己的。中间有人直接跟它说过话、别的会话给它递过话，或者是 DSH 重启以前派的，照旧按认不清挡。
- **认不清的来路都看得见时，门照挡，不再因此退一步。** 有这几种：会话之间递的话、DSH 重启后自动续跑的那句、看 LiveShare 分享的人说的、群友和来客经 dsh-fish 的 `/say` 递的。 以前跑腿的结果插进主人没说完的那一轮，她一翻日记，门就自己放松了，认不清来路的轮从此只记不挡，重启也还在；DSH 重启后自动续跑的那句也会这样。已经这样退过的不会自己收回来，照日志里写的，在 `gate.json` 里加上 `rearm`。别的认不清的误挡了主人，照旧退一步。
- 群友、来客经 dsh-fish 的 `/say` 递的话不再当成主人说的。dsh-fish 1.4.5 和更早的分不出是谁，主人在它页面上说的也会一起挡，这时日志里说一次要更新 dsh-fish。
- `context_query` 的说明里，日子按哪个时区分，照原话库里存的写。新库用本机时区，以前的库照旧是 UTC+9。
- 用 `audience` 1.5.0、`ledger-core` 0.2.6、`config` 0.3.0。

## 0.2.14

- 支持的 DSH 范围放宽到 `<0.5.0`。0.2.13 在 DSH 0.4 上会被宿主整个跳过，账不记、门也不在。
- 同步受众判定 1.4.8 和账本核心 0.2.5。

## 0.2.13

- 用账本核心 0.2.4。Telegram 的来信能分聊天记账：和主人的私聊记成她和主人能看，群和话题各算各的。以前一律记成只有她能看。
- `readers/readers.jsonl` 里给 Telegram 来信多记一个 `telegramText`，是整段文字的带密钥摘要，不含原文和图片。以前的记录不补。

## 0.2.12

- 同步受众判定 1.4.7，识别 Telegram 来信与受限工具调用。

## 0.2.11

- 同步受众判定 1.4.6。原话检索的说明也明确了展开前后文时从哪里取编号。

## 0.2.10

- 同步账本核心 0.2.3。原话检索和只读查询支持导入方核实过的跨条投递。

## 0.2.9

- 采用 `@mochi-fish/ledger-core` 0.2.2，保留不同场合的发言来源，展开前后文时也能看见已有的话题。
- 在看不到便条修改结果的场合，回执会说明改动可能已生效。请先在有权查看的场合核对，避免重复修改。
- 修正心跳里报告的插件版本，并核对插件和账本核心的版本是否与安装包一致。

## 0.2.8

- 更新 `engines.dsh`，覆盖 0.3.0 预发布和正式版本，补列在旧桌面渠道用过的 0.2.1-rc.4。既有账本格式、受众检查和工具注册方式不变。

## 0.2.7

- 严守「无原文证据账」职责边界（`fish-ledger` 绝不采集或落盘任何聊天原文与未送达思维），可选挂接只读 SQLite FTS5（`FACT_SCHEMA_VERSION = 5`）原话检索、跨段聚合与受众快照只读 SQL 工具（`context_search`、`context_aggregate`、`context_query`）：
  - 当插件配置给了 `factDb`（绝对路径或 `~/…`）或设了环境变量 `FISH_FACT_DB` 时注册只读检索与只读 SQL 工具（默认精简为 `context_search` 与 `context_query`，显式设 `factLegacyAggregate: true` 时兼容附带 `context_aggregate`）；`context_search` 支持关键词/负项排除、日期/说话人/场合/话题过滤、`aroundRef` 按 `(ts, rowid)` 展开邻接原话，并附带受众允许的 4 跳关联便条与判断演进链尾栏；每次执行按当轮 `turnGate` 受众（在 `single` 群轮同时传入 `hmacKey` 对齐真群号与证据账 HMAC 假名）与单调撤回墓碑强制过滤（未知或混合受众 Fail-Closed 返回带作用范围的诚实说明），且模型可见字段经统一脱敏不暴露任何裸 QQ 号或裸群号；其中 `context_query` 仅接受单条只读 `SELECT / WITH (CTE)` SQL（无脚本沙盒模式，静态与标量双层封禁 `FORMAT` / `PRINTF` / `RANDOMBLOB` / `ZEROBLOB`），在独立无窗口 Node 子进程池中流式投影裁剪后的内存或盘背只读快照、带单查询隔离硬超时与行数/字节上限流式执行，并在插件 `dispose` 时调用 `closeFactSqlWorkers()` 干净回收子进程。未配置 `factDb` 时不注册任何新工具、不写任何新文件。
- 内生后置过滤（`her_recall`、`her_people`、`her_note`）在配对结构化 `value.items[].id` 时先核验完整 ID 或短编号 `#xxxx` 确实出现在对应 `- ` 行文本中，防止增删行导致位置错位，并兼容 `dsh-fish` 1.3.0 起行尾新增的 `｜覆盖 N%` 栏。
- `dependencies` 钉 `@mochi-fish/ledger-core@0.2.1`、`@mochi-fish/audience@1.4.5`、`@mochi-fish/config@0.2.0`。

## 0.2.6

- 配 `audience` 1.4.4：认 VRChat（种类 `vrc`、工具表的 `vrc` 一行）。插件这边的门、计数直接用 `audience` 的种类和表，没有另写；`byKind` 多一个 `vrc`。
- `dependencies` 钉 `@mochi-fish/audience@1.4.4`；`ledger-core`、`config` 照旧是 `0.2.0`。

## 0.2.5

和桥（`@mochi-fish/fish-bridge`）一起装时用同一份身份配置。

- **身份配置模式**：插件配置写了 `identityFile`，或者没写而环境变量 `FISH_IDENTITY_FILE` 有值，就用 `@mochi-fish/config` 读那份身份配置，证据账根用 `ledgerRootOf` 定（和桥同一个算法），并按线上算：`gate.json` 不在、读不出、根不在或算不出根，门都按 `enforce`，「门配过」成立、内生过滤照做。`@mochi-fish/config` 载不上、身份配置读不出也往严里错。
- 两样都没有时和 0.2.4 逐条一样：什么都不配 = 不写文件、门 `off`、不改工具结果。
- `apply` 收第二个参数（插件配置），只认 `identityFile` 这一个键。
- 门的状态多一项 `identity`（老样子时是 `null`）。
- 配 `audience` 1.4.3（图名表只收结构化附件）：桥在它发布的门对象上放了 `mediaOf` 时，归约时交给 `audience`，插件和桥的图名表一致；桥没放就只有内容块里的附件。
- `ledger-core` 认 `0.1.x` 和 `0.2.x`。
- `dependencies` 钉 `@mochi-fish/ledger-core@0.2.0`、`@mochi-fish/audience@1.4.3`、`@mochi-fish/config@0.2.0`（精确版本）。

## 0.2.4

能当 npm 包 `@mochi-fish/fish-ledger` 装（`dsh plugin --profile <名字> add @mochi-fish/fish-ledger`）。

- 包里带 DSH 的 bundle 清单：`package.json` 的 `dsh.bundle.patch` 指向 `cordis.patch.yml`，只插一行 `id: fish-ledger`，不写配置。`engines.dsh` 写 `>=0.2.2-rc.3 <0.3.0-0`。
- `dependencies` 钉 `@mochi-fish/ledger-core@0.1.1`、`@mochi-fish/audience@1.4.2`（精确版本）。
- 找这两个依赖多认一种：npm 装的包按 Node 的规则解析裸名。顺序是环境变量 → 本地插件旧布局 `../fish-ledger-core/` → 裸名 → 仓库 `packages/` 布局，前三种布局和两个环境变量照旧认。
- **行为改动**：内生过滤（`her_recall`、`her_diary`、`her_people`、`her_note` 的后置过滤）以前只要 `audience` 载上就做，不管账本根和 `gate.json`；现在只在门配过时做（根是部署那份，或者根下有 `gate.json`，任何档、坏的也算）。没有根、或者根是 `FISH_LEDGER_DIR` 给的但根下没有 `gate.json` 时，这四样的结果原样交回。这样陌生人装上、什么都没配时，不会把别的插件的工具结果换成「拿不到」的说明。部署那份（按路径挂、根是 `~/.dsh-fish-ledger`）的行为不变。
- 没配置时的行为写进了 README：不写任何文件、门按 `off`、不改工具结果。

## 0.2.3

- 单调撤回墓碑与内生 `readers <= currentAudience` 过滤，顶层 `readers/readers.jsonl` 读者索引。

## 0.2.2

- `url-public` 先解析再判（配 `audience` 1.4.0 起）：`web_fetch` 的网址是域名时先问 DNS（A、AAAA），解析出任何非公网地址都挡；桥在时借桥那一份解析。

## 0.2.1

- 判定时多给图库根 `memeDirs`（配 `audience` 1.3.0 起）。
