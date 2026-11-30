# 变更记录

## 1.4.3

- 图名表只收结构化附件：消息和 `qq_history` 结果里 `image` / `file` 块的 `attachment.name`，以及调用方经 `turnReduce` 的 `ctx.mediaOf` 交来的附件名。
- `turnReduce` 的 `ctx` 多一个可选的 `mediaOf(src)`：`src` 是 `{ type: 'message', data }` 或 `{ type: 'result', tool: 'qq_history', callId, chat, data }`，回附件文件名或路径的数组；没给、抛错、回的不是数组都按没有。
- 别的判定、导出和给她看的文字与 1.4.2 相同。

## 1.4.2

- 只改注释，判定、导出和给她看的文字与 1.4.1 逐字相同。

## 1.4.1

- 合入 `qq` 操作工具行；主人的规范角色键统一为 `'owner'`，兼容旧配置和旧状态里的旧别名。
