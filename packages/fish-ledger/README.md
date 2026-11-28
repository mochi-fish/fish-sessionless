# @mochi-fish/fish-ledger

挂在 DSH（DeepSeek Harness）插件口子上的证据账写者与受众把门插件（版本 `0.2.3`）。零第三方运行时依赖，动态加载 [`@mochi-fish/ledger-core`](../ledger-core/) 与 [`@mochi-fish/audience`](../audience/)（兼容仓库 `packages/` 布局、`~/.dsh/local-plugins/fish-ledger-core/` 布局以及环境变量 `FISH_LEDGER_CORE` / `FISH_LEDGER_AUDIENCE`）。

## 职责分层

1. **`P0` 证据账与用量汇总**：监听 `session/event`，在 `setImmediate` 时间片队列（单片 ≤ 10 ms）中把消息、工具结果、轮次闭合与模型用量写成只含编号和带盐 HMAC 哈希的追加账行，并在每分钟心跳中更新 `plugin/heartbeat.json`、`plugin/usage-daily.json` 与 `readers/readers.jsonl` 顶层读者索引。
2. **`P1` 受众工具门**：在 `tools/pre-execute`（最外层 `prepend`）与 `tools/post-execute` 执行受众与参数检查；对加入 `allowTools` 的 `web_fetch` 先经 `node:dns`（或与桥共享的解析器）执行 `resolveUrlPublic` 再放行；支持 `off` / `audit` / `enforce` 三档与 `ownerMisblock` 自动退回。
3. **`0.2.3` 单调撤回墓碑与内生受众过滤**：独立于 `gate.json` 档位，在 `tools/post-execute` 中对 `her_recall`、`her_diary`、`her_people`、`her_note` 执行两道后置过滤：
   - **单调墓碑遮罩**：所有轮次（含主人私聊与自醒轮）一律剥除命中 `tombstones/*.jsonl`（拒绝读取任何 `backups/` 子路径）的已撤回条目；
   - **内生 `readers <= currentAudience`**：非私密轮逐条核对 `readers/readers.jsonl`，仅保留覆盖当前单一外人聊天受众或显式公开的记录，无可见记录时回退诚实说明而非谎称「没翻到」。

## 测试

```sh
node --test "packages/fish-ledger/test/*.test.mjs"
```

## 许可

MIT，见 [LICENSE](LICENSE)。
