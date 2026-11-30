# @mochi-fish/reldate

中文相对日期内联注记（`RELDATE_VERSION = '3'`，包版本 `0.3.0`）。在翻查旧消息或历史记录时，把「下周三」「大后天」「三天后」这类相对说法按那句话真正说出的时刻换算成公历日期，紧跟在原词后面补一个括号注记（例如 `下周三（=2026-11-25）`），不改原词。

只用 Node 内置模块（`reldate.mjs` 本身零 `import`），Node 22 起。

## 安装

```sh
npm install @mochi-fish/reldate
```

## 不变量

1. **纯函数**：同样的 `(正文, 锚点, 选项)` 产出逐字节相同的结果。不读 `Date.now()`、进程时区、语言环境、文件或网络，不用 `Intl`、`toLocale*` 或 `new Date()`（公历换算全部走整数算法）。
2. **幂等与可逆**：已经标过注记的正文再过一遍结果不变；`stripRelDates(annotateText(x, ...).text) === stripRelDates(x)`。
3. **语境跳过**：引号内、代码块与路径网址标签内、转述与假设（「他说」「如果…的话」）、习惯说法（「平时」「每次」）、惯用语（「明天会更好」）、过去叙述（「果然三天后…」「当时三个月后…」）、紧跟具体日期的说法、约数（「大概」「三四天前」）以及当地凌晨 `0:00`–`nightEndHour` 的日界敏感词一律跳过并分类计数。
4. **结构感知**：识别 `<group_recent>` 内每行各自的 `HH:MM` 钟点（按 `pinClock` 单独换算锚点），屏蔽引用块与合并转发中的他人旧话。
5. **线性时间**：分句、引号、屏蔽区与语境跨度单遍扫描，50 万字病态输入保持毫秒级完成。

## 用法

```js
import {
  RELDATE_VERSION,
  RELDATE_LEGEND,
  annotateText,
  annotateWindow,
  findRelDates,
  stripRelDates,
  pinClock,
} from '@mochi-fish/reldate'
import { anchorFromRow } from '@mochi-fish/reldate/anchor-from-row'

const anchor = { at: Date.parse('2026-11-19T05:00:00.000Z') } // 当地 2026-11-19 14:00（UTC+9）
const r = annotateText('下周三开会，他说后天先碰一下', anchor, { tzOffsetMin: 540 })
// r.text  -> '下周三（=2026-11-25）开会，他说后天先碰一下'
// r.skips -> { reported: 1 }

const rowAnchor = anchorFromRow(
  { occurredAt: '2026-11-19T15:02:00.000Z' },
  { text: '[23:58] <user_message qq="10000001" nickname="某甲">\n明天见\n</user_message>', tzOffsetMin: 540 },
)
```

| 导出 | 说明 |
|---|---|
| `annotateText(text, anchor, opts)` | 整段加注记，返回 `{ text, hits, skips }` |
| `annotateWindow(fullText, winStart, winEnd, anchor, opts)` | 按整条判语境，只给 `[winStart, winEnd)` 内的命中插注记 |
| `findRelDates(text, anchor, opts)` | 只返回 `{ hits, skips }`，不拼字符串 |
| `stripRelDates(text)` | 剥除本模块格式的 `（=…）` 注记 |
| `localParts(ms, tzOffsetMin)`、`resolveAnchor(anchor, tzOffsetMin, nightEndHour)` | 固定偏移下的当地日历分量与锚点校验 |
| `pinClock(refMs, hh, mm, tzOffsetMin, maxBackMin)` | 把 `HH:MM` 钉到参考时刻之前最近的那一分钟 |
| `anchorFromRow(row, opts)`、`rpcIdMs(rpcId)`、`onebotClockOf(text)` | 从账本行或会话事件提取真实发生时刻锚点（`./anchor-from-row.mjs`） |

`reldate.sha256` 记录 `reldate.mjs` 的 SHA-256，供内嵌拷贝在加载时核对。

## 测试

```sh
node packages/reldate/test-reldate.mjs
```

跑完 `reldate-cases.json` 全部共用用例、幂等/还原性质、3000 条随机混排模糊测试、纯函数沙箱、7 种时区/语言环境子进程对照与 50 万字病态输入性能测试。测试只用合成文字与假号。

## 许可与致谢

MIT，见 [LICENSE](LICENSE)。设计时参考过的三个 MIT 项目（未拷贝代码）及其许可原文见 [THIRD-PARTY-NOTICES](THIRD-PARTY-NOTICES)。
