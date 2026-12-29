# 变更记录

## 1.5.0

- 认直播弹幕（`fish-live` 递的）：信封是 `live:danmaku`、编号是 `sys-im-live-…-m` 的消息归新种类 `live`，进了 `AUDIENCE_KINDS`、`KNOWN_GATED`，`POLICY_DEFAULT` 是 `gate`，`gate.json` 的 `classes` 可以改。以前落成 `unknown`（认不清），门自动退回 `uncertain-only` 以后，弹幕那几轮什么工具都能用；现在照旧真挡。
- 弹幕不归 `group`：和群消息排进同一轮时，`qq_history` 照旧挡，那个群的话不进直播间。`gate.json` 的 `classes` 把 `live` 改成 `open`、`watch` 也一样。
- `classes` 里放宽过 `unknown` 的：弹幕以前跟着它走，现在不跟了，要放宽得另写 `live`。
- 工具表多六行 `fish-live` 的工具。`live_say`、`live_block`、`live_end`、`mc_do`、`mc_chat` 只在这一轮的话全是弹幕（可以掺主人和她自己的）时放，不用再往 `gate.json` 的 `allowTools` 里加；加着的话每一轮都放，群友也能让她下播，建议删掉。`live_peek` 别人引起的轮都挡。`turnGate` 的结果多一个 `onlyLive`。
- 宿主自己写的通知不算来信：`user-approval`、`skill-invocation`、`plugin-reference`、`action-cards`、`tool-goal`、`todo-reminder`、`working-directory`、`timeline-priority`、`tmux-context`、`latest-reminder`、`cua-activity`、`cua-held-inputs`、`cua-inputs-released`、`cordis-host-runner`。以前主人在桌面上改一次审批方式、用一次 `/技能名`，那一轮就算认不清是谁。只有通知、没有来信的轮照旧挡。
- `agent-message`、`subagent-settled`、`session-auto-resume`、`user-question-reply` 照旧按认不清挡，理由写在 `test/host-kinds.test.mjs` 的清单里。清单登记了宿主每一种 `source.kind` 归成什么；设 `FISH_HOST_DIR` 能拿真宿主对一遍。
- `dsh-fish` 的 `/say` 递进来的群友、来客的话不再当成主人说的。编号以 `say-owner-` 开头的才是主人（`dsh-fish` 1.4.6 起这样写），其余 `say-` 按认不清挡。更早的 `dsh-fish` 两种编号一样，主人用 `/say` 说的也会被挡，升到 1.4.6 就好。
- 宿主写明不是主人递的话（`source.principal`，`LiveShare` 的看客）按认不清挡。以前这样的话带着时区，会当成主人在桌面上打的字。
- 工具表补 `dsh-fish` 漏写的十行，都是挡：`bili_look`、`bili_watch`、`bili_speak`、`her_scene`、`her_say`、`her_make`、`her_soul`、`her_stance`、`her_work`、`her_shelf`。判定没变，只是不再算表外的名字。
- 宿主的 `subagent`、`send_message`、`interrupt_agent`、`list_agents`、`skill` 写明挡。判定没变，只是不再算表外的名字。
- `qq` 从「放行」改成「按参数」：别人引起的那几轮，参数里带着本机文件时照 `qqbot_send_file` 查，这个聊天自己的图、这一轮的表情包才放。参数里写成 JSON 字符串的、CQ 码里的一样查；认不准是不是本机文件的，当成是。不带文件的动作和主人的轮不变。
- `selfTest` 多核弹幕那一轮、弹幕和群消息混在一起的那一轮。
- 给她看的字和别的判定与 1.4.8 相同。配合它用的 `fish-bridge`、`fish-ledger` 要一起升：两边版本不一样时，弹幕那几轮按严的算，`live_say` 会被挡。

## 1.4.8

- 会话压缩插件写进来的 `compact-checkpoint` 卡片不再算一条来信，主人独处的那一轮压缩过上下文以后，不会再被当成有别人在场。名单以外的来源照旧按拿不准挡。
- 认 Telegram 访客私聊（`telegram:private:<用户ID>`），按来客算。

## 1.4.7

- 识别 Telegram 私聊、群和话题的受众，保留外部引用的来源限制。允许桥处理 Telegram 的贴纸编号和按当前受众授权的机器人操作。

## 1.4.6

- 宿主重置工具执行环境后会追加一条 `ptc-mode` 提示。受众判定现在跳过这条提示，保留同轮真实来信的限制。

## 1.4.5

- 工具表补四行可选工具明行（缺省均未开启，开启后不再落入 `table-miss`）：
  - `her_archive`（`dsh-fish` 1.3.0 原文档案）：外人轮（群、来客等）一律 `deny`，主人轮照旧不查表。
  - `context_search`、`context_aggregate`、`context_query`（`fish-ledger` 0.2.7 原话事实检索、跨段聚合及物理受众裁剪快照只读 `SELECT` SQL 查询原语）：工具内部先按当轮受众（同时兼容真群号与证据账 HMAC 假名）与单调撤回墓碑裁剪出仅含可见行的只读快照（未知或混合受众一律 Fail-Closed 返回 0 行，群轮快照物理不含任何私聊行、私密便条或私密判断），在独立只读 SQL 子进程中带硬超时流式执行；门表放行以支持群轮在零私聊暴露前提下安全查询本群自身未撤回记录。
- 其余判定、常量与给她看的文字与 1.4.4 逐字相同。

## 1.4.4

- 认 VRChat（桥的可选模块，功能开关 `vrc`）：信封是 `vrc:chatbox` 的消息归新种类 `vrc`。这几轮是桥从游戏日志里读出来送的，里面有别人起的名字，所以 `vrc` 受门管：进了 `AUDIENCE_KINDS`、`KNOWN_GATED`，`POLICY_DEFAULT` 是 `gate`，`gate.json` 的 `classes` 可以改。以前这几轮落成 `unknown`（认不清，按拿不准挡）。
- 工具表多一行 `vrc`（按参数判）：`free`、`stop`、`leave` 哪一轮都放，交还身体、停下动作不拦；`join`、`do`、`look` 只在这一轮受门管的种类全是 `vrc`、而且没有认不清来源的时候放（`turnGate` 的结果多一个 `onlyVrc`，写法同 `onlyMc`）；别的 `action`、`action` 不是字符串、参数不是对象，都拒。以前表里没有这一行，连交还也按 `table-miss` 挡。
- 主人的轮、`open` 的轮照旧不查表。`selfTest` 多核 `vrc` 的交还和借号。
- 工具表多两行 dsh-fish 的 `her_people`、`her_person`，都挡（`her_person` 是 dsh-fish 1.1.3 起才有的：记人、看名单、加叫法、并人、放人）。两样都是她私下的：她怎么看一个人、名单上她写的那句话，外人借她改名单还会让以后的判断挂错人。以前表里没有这两行，群和来客那几轮按 `table-miss` 挡、另计 `tableMiss`；判定没变，只是不再算表外的名字。
- 压缩代理那几行（`compress`、`acp_*` 等）的出处标签 `origin` 从 `billion-context` 改成 `trillion-context`（我们用的 fork 改了名）。`origin` 只是标签，判定不看它；工具名和判定都没变。
- 给她看的字（`GATE_TEXT`、`GATE_TEXT_ID` `gate-v3`、`TOMBSTONE_TEXT`）、别的导出常量（上一条的出处标签除外）和不涉及 `vrc` 的判定，都和 1.4.3 逐字相同。

## 1.4.3

- 图名表只收结构化附件：消息和 `qq_history` 结果里 `image` / `file` 块的 `attachment.name`，以及调用方经 `turnReduce` 的 `ctx.mediaOf` 交来的附件名。
- `turnReduce` 的 `ctx` 多一个可选的 `mediaOf(src)`：`src` 是 `{ type: 'message', data }` 或 `{ type: 'result', tool: 'qq_history', callId, chat, data }`，回附件文件名或路径的数组；没给、抛错、回的不是数组都按没有。
- `GATE_TEXT_ID` 改成 `gate-v3`：账本的 `textId` 一个编号只对一句话。`gate-v2` 是更早那句提到主人的话的编号，1.4.1、1.4.2 沿用了它，同一个编号对了两句话。那句话本身没变。
- 别的判定、导出和给她看的文字与 1.4.2 相同。

## 1.4.2

- 只改注释，判定、导出和给她看的文字与 1.4.1 逐字相同。

## 1.4.1

- 合入 `qq` 操作工具行；主人的规范角色键统一为 `'owner'`，兼容旧配置和旧状态里的旧别名。
