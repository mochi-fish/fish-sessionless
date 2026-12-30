# 改动记录

## 0.2.7

- 整句提问认得问的是谁：写了群友的昵称或者「主人」，他自己说的排在前面，然后是别人提到他的。`searchFacts` 新收一个 `asker`，说「我」时指的就是他，不给就不管「我」；在要建议的（我手机不耐用，有什么建议）也不管。点了名、又没问从前的，把他最近说的一条提到最前。
- 昵称带着括号、表情的，写短的也认：叫「小林(出差中)」的，问「小林」就行。昵称是「今天」「大家」这类常用词的、把昵称改成「主人」的，不认。
- 那几个字只是别的词的一截时不算点名：「主人公」不是主人，「小雨伞」不是小雨。小林、小林子两个人都有时，问小林子就是小林子。靠 Node 自带的中文切词来认，词表里没有的词会认错：「小雨鞋」还是当成在问小雨。切不了词的环境只看字。
- 「现在」后面紧跟「怎么」「哪里」时也认得出是在问现状；「出现在哪里」不再当成在问现状。
- 「小林的狗叫什么」会去找「狗」了，以前只找「小林」。
- 新导出 `hasOwnerOnlyMatch(db, opts)`：照同样的条件，主人和她私下说过的话里有没有对得上的。只回有没有，不回是哪一句。比 `searchFacts` 严：去掉问法和虚词，问的每个字都要在同一句里，问「小林的生日」，「我的生日」不算。没给关键词的、展开前后文的，都算没有。
- 多认一种受众 `{ mode: 'owner-only' }`：主人的私聊（QQ、Telegram）和主人在桌面上说的。群里的、来客的、她和维护助手说的都不算。
- `queryContext`（`context_query`）在两万条以上的库里，接着再查不用再等：库没变、还是同一种读者、撤回名单也一样时，直接用上一句的快照。五万条的库从四百多毫秒到几毫秒，二十万条的从两秒到二三十毫秒。第一句、库刚写过以后的第一句还是要等。
  - 照旧只留一份、闲 15 秒就退；换了读者先关掉旧的再做新的。大的快照放在临时文件里，进程没了它就没了。Linux、macOS 上这个文件没有名字，盘上找不到；Windows 的临时目录里看得见，关了就删。以前也是这样的文件，查完一句就关，现在留到查下一句，最多闲 15 秒。
  - 库写完不到两秒做的快照不留。以前撤回要是和上一次写落在同一格文件时间里，两万条以下的库可能接着翻得到那句。

## 0.2.6

- 主人没有 QQ 也能有账本：`meta.json` 的 `owner.qqPrivate` 写 `null`。漏写、写坏照旧不认。
- 新导出 `ownerMatches(key, meta, ownerQq)`，核账本是不是这位主人的。两边都没有 QQ 才算对得上，只有一边没有不算。
- 原话库（`./fact-store`）按哪个时区分日子，现在存在库里。新建的库用建库那台机器的时区，以前建的库照旧是 UTC+9。写和查都从库里拿，`appendTurnFactsAsync`、`searchFacts` 这些不用改调用。以前不在 UTC+9 的机器上，「昨天」会差几个小时。
- 新导出 `localTzOffsetMin`、`factTzOffsetMin`、`tzLabel`。
- 整句提问翻原话好用多了：什么、哪、谁、吗、问号，或四个词以上的英文问句，不再要求对上大半句，答在下一句也翻得到。问「现在」「目前」时最近说的在前。同一套英文题（LoCoMo）里，答案在前五条的从四成多到近七成。
- 提问时英文词的各种写法都认，`paint` 找得到 painted，`buy` 找得到 bought。关键词查询照旧，只认原词。
- 只对上一部分的也列出来，每条标明，抬头也说清楚；没说过的事不再当成翻到了。
- 存进一长串点（比如文档目录）不再卡死整个进程。
- `searchFacts` 多认一个 `keywords: true`：`query` 是程序拼好的关键词，里面有「谁」「哪」也不当成提问。`scanStateDrift` 用的就是它。
- 新增 `fact-rank.mjs`、`en-forms.mjs` 两个文件，只抄单个文件用的要一起抄。
- 宿主自己写的通知多认十七种（改审批方式、`/技能名`、计划模式这些），跟 `audience` 1.5.0 不算来信的那几种对齐。以前记成来路不明，现在记成宿主。读者没变，还是只有她。

## 0.2.5

- Telegram 访客私聊按各自的聊天定读者，只有她和那位访客能看。

## 0.2.4

- 认得主人的 Telegram 私聊、Telegram 的群和话题。私聊记成她和主人能看，里面混着别人的话时只给她自己看；群和话题各算各的，记的是假名。
- Telegram 的原话按各自的聊天认编号，正文里提到的 QQ 消息编号不会拿去对 QQ 的撤回记录。

## 0.2.3

- 接受导入方已核实的投递消息号。拆成多条发出的原话能跟随相应气泡撤回，按编号仍能定位各条消息。

## 0.2.2

- 她在不同场合说出同一句话时，保留各自的发送记录。检索、聚合和只读查询按同样的方式区分来源。
- 用 `aroundRef` 展开原话前后的消息时，逐行显示已有的话题。没有话题的记录原样显示。

## 0.2.1

新增两个基于 Node 22 内置 `node:sqlite`（`DatabaseSync` + `FTS5`）的子模块导出，保持主入口「无原文证据账」零改动、零外部依赖与 `0.2.x` 完全兼容：

- `./fact-store`（`fact-store.mjs`，`FACT_SCHEMA_VERSION = 5`）：只读派生原话事实、跨段聚合、受众快照只读 SQL 子进程池执行与小批次/后台子进程 WAL 增量入库引擎。
  - `facts_fts`（`USING fts5(grams, topic, tokenize = 'unicode61')`）按整数 `rowid = facts.rowid` 直接关联，`O(log N)` 单行增删并在旧版 schema 打开时分块（每批 1000 行）自动迁移补齐 `stripped_hash` 与索引；`ingestFacts` 与 `reconcileFactStore` 按 250 行小批次提交事务避免长持写锁，同步连接上限收敛为 `busy_timeout = 1000ms` 与最多 2 次短重试，并提供无窗口子进程异步串行写入 `appendTurnFactsAsync`（宿主事件循环零阻塞）；
  - R1–R5 受众隔离与跨源去重/撤回闭环：owner 模式物理排除仅含 `['fish']` 的非主人私聊，保留 `qq:(group|private):h<16hex>` 假名通道；导出 `mergeFactReaders` 在对账时修复误缩的群读者表并严格保持单调墓碑；新增 `stripMediaAndRoutingMarkers` 与 `stripped_hash` 支持 1–5 字及剥除媒体/引用/@ 后的 24h 滞后 `heard` 1 对 1 镜像匹配与撤回联动，严禁折叠带不同显式 `mid` 的重复短句；`aroundRef` 按 `(ts, rowid)` 顺序排列并隔离 legacy `qq:private`；导出 `loadOrCreateFactHmacKey` 与 `toKeyedPrivateChannel`；`searchFacts` 关键词检索附带受众允许的 4 跳便条与判断演进链尾栏（`relatedState`）；
  - 导出并在 `searchFacts`、`aggregateFacts` 与 `projectAudienceSnapshot` 全链路应用 `sanitizeVisibleFactFields`（剥除模型可见字段中的 `qq:(group|private):<数字>`、`rt:qq:(group|private):<数字>` 与 6 位以上裸号码，保留 `h<16hex>` 假名与内部 `fact_refs` 的 `aroundRef`/撤回关联）；
  - `projectAudienceSnapshot` 改用 `stmt.iterate()` 全流式投影（`<= 25,000` 行走内存快照，`> 25,000` 行自动切换盘背匿名临时库并后建索引支撑 250k+ 行低内存查询；静态与 SQLite 标量覆盖双层封禁 `FORMAT` / `PRINTF` / `RANDOMBLOB` / `ZEROBLOB`，彻底移除脚本沙盒模式），采用有界单查询独占子进程池（上限 4 并发带 FIFO 等待队列、最多 2 个空闲子进程、最多缓存 1 份 `<= 20,000` 行快照、`15s` 空闲自退，超时只杀当次查询子进程）、导出 `closeFactSqlWorkers()`，并在 `resolveHeadlessNodeRuntime()` 实测校验 `Node >= 22` 且剥除错误输出中的全部本机路径。
- `./drift-scanner`（`drift-scanner.mjs`）：零模型调用的确定性状态失步查证、冗余簇识别与常驻最小地图生成器。缺省受众严格 Fail-Closed（`{ mode: 'closed' }`），仅在非群聊的主人/自身私密原话上校验同分句或相邻分句关键词与明确完结/改口信号共现（要求明确完结标记并拦截将来/祈使/请求句式如「明天…顺便把…买好」「记得把…买好」、否定/未定前缀与疑问分句，以及单关键词跨分句误配）；按 `note:<id>` / `topic:<topic>` 聚簇按优先级排序且默认 `singleCluster !== false` 仅返回最高优先级单一同质簇；导出 `findRedundantStateClusters`（基于确定性 CJK 2-gram Jaccard 相似度标记近重复在办便条与活跃信念簇）、`renderNightlyEvidence`、`buildResidentMap` 与 `buildCrossAudienceFactOverview`。

## 0.2.0

中性版：主人的角色键一律是 `'owner'`。

- 写：`openWriter` 写出的行，`author` 和 `readers` 里旧账的别名改成 `'owner'`。
- 读：`unionReaders`、`intersectReaders` 把旧别名当 `'owner'`；新导出 `normReaders`（读者表规整）、`normalizeRow`（一行的浅拷贝）；`readRows` 多一个 `normalize` 选项（缺省 `false`，照文件原样读）。
- `normalizeRow` 规整的地方：`author`、`readers`；`data` 和 `data.gate` 里的读者表（`envelopeReaders`、`readersUnion`、`readersStrict`）、门记的类别（`kinds`、`gatedBy`、`uncertainKinds`）、旧的「主人在不在」键（改成 `ownerPresent`）、`blockClass` 的两个旧名（改成 `ownerMisblock`、`ownerPresentBlocked`）。没有要改的原样回同一个对象。
- 接着旧账写不用迁移：0.2.0 的写者从旧账的尾巴接着数、写进同一个文件，旧行在盘上原样不动；同一本账里新旧两种行混着时，读的人用 `normalize: true` 或 `normalizeRow` 读出来是一个样，`reconcile` 规不规整结果一样（测试「旧账接着写」）。
- 新导出常量 `OWNER_ROLE`（`'owner'`）、`LEGACY_OWNER_ROLES`。
- 代理的根（`proxyLedgerRoot`）认车道记号先看 `TRILLION_LAUNCHER_LANE`（trillion-context 的 launcher 写），没有才看 `BILI_LAUNCHER_LANE`（fork 以前的 billion-context 只写这个）。
- `VERSION` 改成 `0.2.0`。只加了导出、没有删改；核版本的模块要认 `0.2.` 开头（`fish-ledger` 0.2.5 起认）。
- README 改正：以前写「`readersOfChat` 接受旧别名」，其实它只出 `'owner'`，旧别名是在读者代数和读旧行时认的。

## 0.1.1

- 第一次公开（这份记录从 0.2.0 起记）。
