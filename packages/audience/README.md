# @mochi-fish/audience

按受众判定工具调用权限的纯函数核心（`AUDIENCE_VERSION = '1.5.0'`）。模块本身零 `import`，不读文件系统、环境变量、系统时钟或随机数，可直接作为 ES Module 导入（供 [`fish-ledger`](../fish-ledger/) 使用），也可剥除行首 `export ` 后内嵌进单文件桥作同表兜底。

## 安装

```sh
npm install @mochi-fish/audience
```

```js
import { newState, turnReduce, toolVerdict, gateConfig } from '@mochi-fish/audience'
```

## 核心机制

1. **只升不降的轮次受众归约（`turnReduce` / `turnGate`）**：按 `session/event` 归约当轮在场消息来源；群聊、来客私聊、直播弹幕、他人便条、未核验来源或丢失 `turn/start` 一律落入 `gate`（失败即关），主人私聊、桌面输入与自醒轮为 `open`。宿主自己写的通知不算来信（`1.5.0` 起补齐），只有通知的轮照旧 `gate`；宿主每一种 `source.kind` 的归类和理由见 [`test/host-kinds.test.mjs`](test/host-kinds.test.mjs)。规范角色键为 `'owner'`（`gateConfig` 与 `mergeTurns` 同时兼容旧别名 `'cat'`）。
2. **精确白名单与参数边界（`GATE_TABLE` / `toolVerdict`）**：表外工具默认拒绝；按参数放行的工具逐项校验聊天归属（`qq_history`、`qq_group_switch`）、当轮同聊天媒体或表情包图库根（`read_image`、`qqbot_send_file`、`doubao_paint`、`learn_meme`）、显式 `allowPaths`（`read`、`glob`、`grep`）、只加不读（`her_note`）与未折叠视图（`acp_status`）；`1.4.1` 起包含 `qq` 操作工具行。
   「当轮同聊天媒体」那张图名表只收结构化附件：消息或 `qq_history` 结果里 `image` / `file` 块的 `attachment.name`，以及调用方经 `turnReduce` 的 `ctx.mediaOf` 交来的附件名（`1.4.3`）。
   我的世界、VRChat 两个可选模块按「这一轮受门管的种类是不是只有它自己」判：`mc` 只在只有 `mc` 的轮放；`vrc` 的 `free` / `stop` / `leave`（交还身体、停下动作）哪一轮都放，`join` / `do` / `look` 只在只有 `vrc`、而且没有认不清来源的轮放（`1.4.4`）。
   `1.4.5` 起补充 `her_archive`（群与来客轮一律 `deny`）与 `context_search`、`context_aggregate`、`context_query`（工具内部在只读 SQLite 快照层强制受众与撤回过滤，支持群轮安全查询本群自身未撤回记录）四行可选工具明行。
   `1.5.0` 起认直播弹幕（信封 `live:danmaku`，种类 `live`）：`live_say`、`live_block`、`live_end`、`mc_do`、`mc_chat` 只在这一轮的话全是弹幕（可以掺主人和她自己的）时放，`live_peek` 一律挡；`dsh-fish` 漏写的十样、宿主派活的几样和 `skill` 写明挡，判定没变。
3. **先解析再判的公网地址检查（`url-public`）**：当 `web_fetch` 加入 `allowTools` 时，先经 `urlTarget` 拦截回环、私网、特殊用途域名与非 HTTP(S) 协议；对域名要求调用方通过 `resolveUrlPublic` + `lookupResolver` 同时查询 A / AAAA 记录，任一返回地址非公网、超时或解析出错即拒绝。
4. **中性诚实拒答与误挡自动退回（`GATE_TEXT` / `blockClassOf`）**：拦截时返回不含角色私名与代词的固定诚实说明，避免模型把权限拦截误记为「查过、没有」；主人轮若仅因未识别来源触发拦截（`ownerMisblock`），支持自动退回 `uncertain-only` 观察档。

## 测试

```sh
node --test "packages/audience/test/*.test.mjs"
```

宿主升级以后，拿它的包对一遍 `source.kind` 的清单，多了没登记的会报出来：

```sh
FISH_HOST_DIR=<宿主的 node_modules/@deepseek-ai> node --test packages/audience/test/host-kinds.test.mjs
```

## 许可

MIT，见 [LICENSE](LICENSE)。
