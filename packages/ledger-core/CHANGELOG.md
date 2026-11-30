# 改动记录

## 0.2.0

中性版：主人的角色键一律是 `'owner'`。

- 写：`openWriter` 写出的行，`author` 和 `readers` 里旧账的别名改成 `'owner'`。
- 读：`unionReaders`、`intersectReaders` 把旧别名当 `'owner'`；新导出 `normReaders`（读者表规整）、`normalizeRow`（一行的浅拷贝，`author`、`readers`、`data.envelopeReaders` 规整）；`readRows` 多一个 `normalize` 选项（缺省 `false`，照文件原样读）。
- 新导出常量 `OWNER_ROLE`（`'owner'`）、`LEGACY_OWNER_ROLES`。
- `VERSION` 改成 `0.2.0`。只加了导出、没有删改；核版本的模块要认 `0.2.` 开头（`fish-ledger` 0.2.5 起认）。
- README 改正：以前写「`readersOfChat` 接受旧别名」，其实它只出 `'owner'`，旧别名是在读者代数和读旧行时认的。

## 0.1.1

- 第一次公开（这份记录从 0.2.0 起记）。
