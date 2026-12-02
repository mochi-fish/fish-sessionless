# 改动记录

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
