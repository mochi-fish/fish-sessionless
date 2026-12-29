# @mochi-fish/ledger-core

岸边证据账与本地原话事实底座的纯 JavaScript 核心（`SCHEMA = 1`，`FACT_SCHEMA_VERSION = 5`）。只用 Node.js 内置模块（`fs`、`path`、`crypto`、`os`、`perf_hooks`、`node:sqlite`、`node:child_process`、`node:worker_threads`），零外部依赖，供路由桥、宿主插件 [`fish-ledger`](../fish-ledger/) 与离线对账工具共用。

## 安装

```sh
npm install @mochi-fish/ledger-core
```

```js
import { ledgerRoot, openWriter, utteranceHash } from '@mochi-fish/ledger-core'
import { openFactStore, searchFacts, queryContext, FACT_SCHEMA_VERSION } from '@mochi-fish/ledger-core/fact-store'
import { scanStateDrift, findRedundantStateClusters, buildResidentMap } from '@mochi-fish/ledger-core/drift-scanner'
```

## 设计边界

1. **零原文落盘**：账本只存消息与调用编号、带盐 HMAC-SHA256 哈希、渠道假名（`h` + 16 位十六进制）、字数、Token 计数与模型名；不存正文、工具参数、工具输出、昵称或真实绝对路径。
2. **绝不向外抛异常**：所有导出函数在坏参数、坏 JSON、锁冲突或磁盘报错时均返回约定的安全值（`null`、空数组或带 `error` 状态的写者），不阻塞宿主主链。
3. **单写者租约与半行隔离**：`openWriter` 通过 `writer.lock`（5 分钟租约、死进程与超时接管）、`seq.json` 检查点与末尾换行符校验保证 `lseq` 严格递增；遇到断电或强杀留下的半行自动补换行并记录 `op/torn-tail`。
4. **中性角色键**：主人的角色键（作者、读者）一律是 `'owner'`（`OWNER_ROLE`），如主人的私聊或桌面打字推导为 `readers: ['fish', 'owner']`。旧账里的别名（`LEGACY_OWNER_ROLES`，只有 `'cat'`）读的时候认成 `'owner'`：`unionReaders`、`intersectReaders`、`normReaders`、`normalizeRow` 都这样认，`readRows(file, { normalize: true })` 读出来就是规整过的；`openWriter` 写出的行的 `author`、`readers` 里有旧别名也改成 `'owner'`。`readRows` 缺省照文件原样读（对账、核哈希用）。`normalizeRow` 除了 `author`、`readers`，还规整 `data` 和 `data.gate` 里的读者表（`envelopeReaders`、`readersUnion`、`readersStrict`）、门记的类别（`kinds`、`gatedBy`、`uncertainKinds`）、旧的「主人在不在」键（改成 `ownerPresent`）和 `blockClass` 的两个旧名。旧账不用迁移：0.2.0 接着旧账写，新旧两种行在同一个文件里混着，读的时候规整就是一个样。

## 主要导出

| 分类 | 导出函数 / 常量 |
|---|---|
| 常量 | `SCHEMA`、`VERSION`、`WRITERS`、`KINDS`、`LIMITS`、`RID_RE`、`FISH_REQUEST_HEADER`、`FISH_REQUEST_CAPABILITY`、`SYM`、`OWNER_ROLE`、`LEGACY_OWNER_ROLES`、`MEM_TOOL_PREFIX` |
| 根与配置 | `ledgerRoot`、`proxyLedgerRoot`、`readMeta`、`loadKey`、`readConfig`、`maskPath` |
| 哈希与假名 | `canonicalJson`、`hmacHex`、`hashOf`、`utteranceHash`、`contentHash`、`argsHash`、`sayHash`、`messageDigest`、`toolsDigest`、`manifestHash`、`egressHash`、`pseudoId`、`ownerMatches`、`pseudoChat`、`pseudoAddress`、`sessionRef`、`baseSid` |
| 信封与读者 | `envelopeOf`、`gateOf`、`readersOfChat`、`classifyRoute`、`classifyUserMessage`、`unionReaders`、`intersectReaders`、`normReaders`、`normReaderRole`、`normalizeRow`、`derivedOfTool` |
| 读写与对账 | `openWriter`、`listLedgerFiles`、`tailSeq`、`readRows`、`readJson`、`writeJsonAtomic`、`manifestDelta`、`chainOf`、`rollupUsage`、`reconcile` |
| 杂项 | `isoOf`、`localDay`、`localMonth`、`providerOf`、`randomInstance`、`procStartIso` |
| `./fact-store`（`FACT_SCHEMA_VERSION = 5`） | `openFactStore`、`ingestFacts`、`ingestNotes`、`ingestBeliefs`、`appendTurnFacts`、`appendTurnFactsAsync`、`reconcileFactStore`、`markTombstoned`、`searchFacts`、`aggregateFacts`、`queryFactsSql`、`queryContext`、`projectAudienceSnapshot`、`closeFactSqlWorkers`、`sanitizeVisibleFactFields`、`mergeFactReaders`、`stripMediaAndRoutingMarkers`、`loadOrCreateFactHmacKey`、`toKeyedPrivateChannel`、`localTzOffsetMin`、`factTzOffsetMin`、`tzLabel` |
| `./drift-scanner` | `scanStateDrift`、`findRedundantStateClusters`、`renderNightlyEvidence`、`buildResidentMap`、`buildCrossAudienceFactOverview` |

## 主人没有 QQ

`meta.json` 的 `owner.qqPrivate` 写 `null`，就是一本没有 QQ 主人的账（0.2.6 起，漏写不算）。要核账本是不是这位主人的，用 `ownerMatches(key, meta, ownerQq)`，没有 QQ 传 `null` 或 `'0'`。两边都没有才算对得上，只有一边没有不算。

## 原话库按哪个时区分日子

`day_key` 在写进库的时候就算好了，所以一个库从头到尾只用一个时区，存在库的 `meta` 表里（0.2.6 起）。新建的库用建库那台机器的时区，也可以在 `openFactStore` 里传 `tzOffsetMin`。更早建的库都是 UTC+9，照旧。

写和查都不用传时区，会从库里拿。`factTzOffsetMin(db)` 能读出来，`tzLabel(分钟数)` 写成 `UTC+9` 这样给人看。换时区要重建库。

## 原段与实际发出的消息

同一次发送可能拆成几条消息，一条消息也可能跨过两个原段。导入方核实了作者、读者、投递回执和完整文字后，可在每条原段记录的 `deliveryMids` 中按发送顺序列出与它重叠的消息号。只凭相近的时间或相似的文句无法确定这层关系。没有依据就留空。

`msgIds` 仍用于定位实际的消息。按消息号撤回时，覆盖它的原段会一起隐藏，其他气泡保留原有编号和读者。检索和计数会省去被完整覆盖的重复文字。只读 SQL 优先展示看得见的实际投递。已建的库需要导入方补齐关联，单独升级核心不会推测旧记录的来源。

## 版本核对

用它的模块按 `SCHEMA === 1` 且 `VERSION` 的大版本核（`fish-ledger` 0.2.5 起认 `0.1.` 和 `0.2.`）。`0.2.1` 在主入口保持完全兼容的同时新增 `./fact-store` 与 `./drift-scanner` 子路径导出。

## 测试

```sh
node --test "packages/ledger-core/test/*.test.mjs"
```

包含纯函数与异常注入单测，以及多子进程锁竞争、SIGKILL 半行恢复、分卷和 `lseq` 连续性并发测试。

## 许可

MIT，见 [LICENSE](LICENSE)。
