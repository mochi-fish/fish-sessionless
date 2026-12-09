# THIRD-PARTY-NOTICES 对照表：桥逐字认的上游原文

这张表把桥的锚点体检表（升上游插件之前跑的 [`tools/anchor-check.mjs`](tools/anchor-check.mjs)）里的每一行，以及表外几处照抄上游的地方，对到同目录 [`THIRD-PARTY-NOTICES`](THIRD-PARTY-NOTICES) 的条目（B1–B10）上。这张表只在仓库里，不进 npm 包。

- 「锚点」：桥在代码里逐字写着、用来认上游输出的字（字符串或正则），体检时去上游包的指定文件里数。
- 「文件」：桥 import 或按路径读的上游内部文件和导出名。只是接口名，不拷代码；也列在这里，方便升级时一起看。
- 「方法」：桥替换、包装或调用的上游原型方法和字段名。同上。

锚点体检表改了（加行、删行），这张表跟着改：每一行都要对得上一条 NOTICES。

## 数一数

| 包 | 锚点 | 文件 | 方法 | 合计 | NOTICES |
|---|---|---|---|---|---|
| dsh-fish | 105 | 12 | 0 | 117 | B1 dsh-fish |
| dsh-onebot-qq | 17 | 9 | 8 | 34 | B2 dsh-onebot-qq |
| dsh-doubao-painter | 6 | 0 | 0 | 6 | B5 dsh-doubao-painter |
| dsh-meme | 4 | 2 | 0 | 6 | B3 dsh-meme |
| dsh-memewiki | 3 | 0 | 0 | 3 | B4 dsh-memewiki |

## 锚点

| # | 包 | 锚点 | 上游文件 | NOTICES |
|---|---|---|---|---|
| 1 | dsh-fish | `FISH_SECTION` | lib/identity.js | B1 dsh-fish |
| 2 | dsh-fish | `FISH_WAKE_SECTION` | lib/identity.js | B1 dsh-fish |
| 3 | dsh-fish | `FISH_WAKE_NOW_CONTEXT` | lib/identity.js | B1 dsh-fish |
| 4 | dsh-fish | `FISH_WAKE_HINT` | lib/identity.js | B1 dsh-fish |
| 5 | dsh-fish | `'dsh-fish/busy'` | lib/scheduler.js | B1 dsh-fish |
| 6 | dsh-fish | `'dsh-fish/card'` | lib/askinchat.js | B1 dsh-fish |
| 7 | dsh-fish | `'dsh-fish/answer'` | lib/index.js | B1 dsh-fish |
| 8 | dsh-fish | `'fish-wake'（source.kind）` | lib/deliver.js, lib/scheduler.js | B1 dsh-fish |
| 9 | dsh-fish | `FISH_NOTE_ID` | lib/sessionnote.js | B1 dsh-fish |
| 10 | dsh-fish | `FISH_WAKE_SELF` | lib/scheduler.js | B1 dsh-fish |
| 11 | dsh-fish | `FISH_WAKE_FRESH` | lib/scheduler.js | B1 dsh-fish |
| 12 | dsh-fish | `FISH_WAKE_FIXES[距你上次醒来]` | lib/dreamtable.js | B1 dsh-fish |
| 13 | dsh-fish | `FISH_WAKE_FIXES[几行字还摊在那儿]` | lib/dreamtable.js | B1 dsh-fish |
| 14 | dsh-fish | `FISH_WAKE_FIXES[不是谁找你]` | lib/proactive.js | B1 dsh-fish |
| 15 | dsh-fish | `FISH_DIGEST_TAIL` | lib/scheduler.js | B1 dsh-fish |
| 16 | dsh-fish | `FISH_DIGEST_HEAD` | lib/scheduler.js | B1 dsh-fish |
| 17 | dsh-fish | `FISH_DIGEST_LEAD` | lib/scheduler.js | B1 dsh-fish |
| 18 | dsh-fish | `FISH_DIGEST_HEAD_116` | lib/scheduler.js | B1 dsh-fish |
| 19 | dsh-fish | `FISH_DIGEST_FOLD` | lib/scheduler.js | B1 dsh-fish |
| 20 | dsh-fish | `FISH_NOTE_MARK` | lib/note.js | B1 dsh-fish |
| 21 | dsh-fish | `FISH_NOTE_MARK[没写日子的]` | lib/note.js | B1 dsh-fish |
| 22 | dsh-fish | `FISH_NOTE_MARK[没写日子的]@1.0.7` | lib/note.js | B1 dsh-fish |
| 23 | dsh-fish | `FISH_APPOINT_MARK` | lib/appoint.js | B1 dsh-fish |
| 24 | dsh-fish | `FISH_RECALL_WATCH` | lib/persona.js | B1 dsh-fish |
| 25 | dsh-fish | `FISH_SAY_BRIEF` | lib/persona.js | B1 dsh-fish |
| 26 | dsh-fish | `FISH_LEAVE_SEEN` | lib/persona.js, lib/letter.js | B1 dsh-fish |
| 27 | dsh-fish | `FISH_LEAVE_LINES_SEEN` | lib/persona.js | B1 dsh-fish |
| 28 | dsh-fish | `FISH_LEAVE_LINE3_SEEN` | lib/persona.js | B1 dsh-fish |
| 29 | dsh-fish | `FISH_LEAVE_PARAM_SEEN` | lib/letter.js | B1 dsh-fish |
| 30 | dsh-fish | `FISH_TOOL_OWNER「到点会按{T}当时的答复」` | lib/ask.js | B1 dsh-fish |
| 31 | dsh-fish | `FISH_TOOL_OWNER「{T}答了之后，这条答复」` | lib/ask.js | B1 dsh-fish |
| 32 | dsh-fish | `FISH_TOOL_OWNER「或者{T}递过来的链接」` | lib/look.js | B1 dsh-fish |
| 33 | dsh-fish | `FISH_TOOL_OWNER「或{T}递过来的链接」` | lib/sub.js | B1 dsh-fish |
| 34 | dsh-fish | `FISH_TOOL_OWNER「如果是回{T}的某句话（{T}先提的）」` | lib/capture.js | B1 dsh-fish |
| 35 | dsh-fish | `FISH_TOOL_OWNER「分得清「{T}要求的」和」` | lib/capture.js | B1 dsh-fish |
| 36 | dsh-fish | `FISH_TOOL_OWNER「reunion={T}不在之后」` | lib/capture.js | B1 dsh-fish |
| 37 | dsh-fish | `FISH_TOOL_OWNER「不是交给{T}看的」` | lib/capture.js | B1 dsh-fish |
| 38 | dsh-fish | `FISH_TOOL_OWNER「{T}提过的一件事」` | lib/capture.js | B1 dsh-fish |
| 39 | dsh-fish | `FISH_TOOL_OWNER「如果是回{T}的某句话，」` | lib/capture.js | B1 dsh-fish |
| 40 | dsh-fish | `FISH_TOOL_OWNER「分得清是{T}要求的还是」` | lib/capture.js | B1 dsh-fish |
| 41 | dsh-fish | `FISH_TOOL_OWNER「你亲耳听到{T}说的」` | lib/capture.js | B1 dsh-fish |
| 42 | dsh-fish | `FISH_TOOL_OWNER「别人转述{T}的话」` | lib/capture.js | B1 dsh-fish |
| 43 | dsh-fish | `FISH_TOOL_OWNER「跟{T}约一件具体的事」` | lib/appoint.js | B1 dsh-fish |
| 44 | dsh-fish | `FISH_TOOL_OWNER「{T}想看自己会去看」` | lib/make.js | B1 dsh-fish |
| 45 | dsh-fish | `FISH_TOOL_OWNER「等{T}回话」` | lib/note.js | B1 dsh-fish |
| 46 | dsh-fish | `FISH_TOOL_OWNER「{T}提过的朋友」` | lib/herperson.js | B1 dsh-fish |
| 47 | dsh-fish | `FISH_TOOL_OWNER「第一行永远是{T}本人，写着你现在怎么叫{T}）」` | lib/herperson.js | B1 dsh-fish |
| 48 | dsh-fish | `FISH_TOOL_OWNER「比如「{T}的朋友，嘴硬」」` | lib/herperson.js | B1 dsh-fish |
| 49 | dsh-fish | `FISH_TOOL_OWNER「heard（{T}对你说的话）」` | lib/recall.js | B1 dsh-fish |
| 50 | dsh-fish | `FISH_TOOL_OWNER「answer（{T}回你的话）」` | lib/recall.js | B1 dsh-fish |
| 51 | dsh-fish | `FISH_TOOL_OWNER「要让{T}在对话里看见」` | lib/proactive.js | B1 dsh-fish |
| 52 | dsh-fish | `PERSON_OWNER_HEAD_RE` | lib/herperson.js | B1 dsh-fish |
| 53 | dsh-fish | `PERSON_OWNER_ROW_RE` | lib/herperson.js | B1 dsh-fish |
| 54 | dsh-fish | `PERSON_OWNER_SELF_RE` | lib/herperson.js | B1 dsh-fish |
| 55 | dsh-fish | `PERSON_OWNER_CALL_RE` | lib/herperson.js | B1 dsh-fish |
| 56 | dsh-fish | `FISH_WATCH_LINE` | lib/persona.js | B1 dsh-fish |
| 57 | dsh-fish | `FISH_ALLOW_LINE` | lib/persona.js | B1 dsh-fish |
| 58 | dsh-fish | `FISH_ALLOW_LINE[1.2.0]` | lib/persona.js | B1 dsh-fish |
| 59 | dsh-fish | `FISH_LOOK_BRIEF` | lib/browse.js | B1 dsh-fish |
| 60 | dsh-fish | `FISH_SPEAK_UNDER` | lib/browse.js | B1 dsh-fish |
| 61 | dsh-fish | `FISH_NOTE_OWN` | lib/outing.js, lib/say.js, lib/possess.js | B1 dsh-fish |
| 62 | dsh-fish | `FISH_NOTE_BILI` | lib/at.js, lib/comment.js | B1 dsh-fish |
| 63 | dsh-fish | `FISH_SUB_LINE` | lib/persona.js | B1 dsh-fish |
| 64 | dsh-fish | `'bili_sub'（HIDDEN 里的工具名）` | lib/sub.js | B1 dsh-fish |
| 65 | dsh-fish | `FISH_TOOLS_SECTION` | lib/identity.js | B1 dsh-fish |
| 66 | dsh-fish | `FISH_FOLD_NOTE` | lib/restrict.js | B1 dsh-fish |
| 67 | dsh-fish | `FISH_BELIEFS_SECTION` | lib/identity.js | B1 dsh-fish |
| 68 | dsh-fish | `FISH_CATALOG_SECTION` | lib/identity.js | B1 dsh-fish |
| 69 | dsh-fish | `FISH_CATALOG_TAIL` | lib/selfdoc.js | B1 dsh-fish |
| 70 | dsh-fish | `'RULES.md'（能读不能写）` | lib/selfdoc.js | B1 dsh-fish |
| 71 | dsh-fish | `'她认识的人.md'（能读不能写）` | lib/peopledoc.js | B1 dsh-fish |
| 72 | dsh-onebot-qq | `QQ_PLAIN_HEAD_RE` | lib/chat.js | B2 dsh-onebot-qq |
| 73 | dsh-fish | `RECALL_HEARD_RE` | lib/recall.js | B1 dsh-fish |
| 74 | dsh-fish | `RECALL_HEARD_RE[1.2.0]` | lib/recall.js | B1 dsh-fish |
| 75 | dsh-fish | `RECALL_HEARD_RE[来路]` | lib/recall.js | B1 dsh-fish |
| 76 | dsh-fish | `RECALL_HEARD_RE[记法来路]` | lib/recall.js | B1 dsh-fish |
| 77 | dsh-fish | `RECALL_COVER_RE` | lib/recall.js | B1 dsh-fish |
| 78 | dsh-fish | `RECALL_HEARD_EXCERPT_RE` | lib/recall.js | B1 dsh-fish |
| 79 | dsh-fish | `RECALL_TALLY_RE` | lib/recall.js | B1 dsh-fish |
| 80 | dsh-fish | `RECALL_HEARD_LINK_RE` | lib/recall.js | B1 dsh-fish |
| 81 | dsh-fish | `HEARD_CONFLICT_RE` | lib/persona.js | B1 dsh-fish |
| 82 | dsh-fish | `HEARD_CONFLICT_SAID_RE` | lib/persona.js | B1 dsh-fish |
| 83 | dsh-fish | `HEARD_ANCHOR_RE` | lib/speechanchor.js | B1 dsh-fish |
| 84 | dsh-fish | `HEARD_ANCHOR_RULE_RE` | lib/speechanchor.js | B1 dsh-fish |
| 85 | dsh-fish | `HEARD_ANCHOR_LIST_RE` | lib/speechanchor.js | B1 dsh-fish |
| 86 | dsh-fish | `HEARD_ANCHOR_LIST_RE@1.0.7` | lib/speechanchor.js | B1 dsh-fish |
| 87 | dsh-fish | `HEARD_ANCHOR_OWN_RE` | lib/speechanchor.js | B1 dsh-fish |
| 88 | dsh-fish | `KNOW_HEAD_RE` | lib/persona.js | B1 dsh-fish |
| 89 | dsh-fish | `KNOW_HEAD_RE@1.1.0` | lib/people.js | B1 dsh-fish |
| 90 | dsh-fish | `KNOW_FIRST_RE` | lib/persona.js | B1 dsh-fish |
| 91 | dsh-fish | `KNOW_FIRST_RE@1.1.0` | lib/people.js | B1 dsh-fish |
| 92 | dsh-fish | `KNOW_HEARD_RE` | lib/persona.js | B1 dsh-fish |
| 93 | dsh-fish | `KNOW_HEARD_RE@1.1.0` | lib/people.js | B1 dsh-fish |
| 94 | dsh-fish | `KNOW_SAY_RE` | lib/persona.js | B1 dsh-fish |
| 95 | dsh-fish | `KNOW_SAY_RE@1.1.0` | lib/people.js | B1 dsh-fish |
| 96 | dsh-fish | `KNOW_GUESS_RE` | lib/persona.js | B1 dsh-fish |
| 97 | dsh-fish | `KNOW_GUESS_RE@1.1.0` | lib/people.js | B1 dsh-fish |
| 98 | dsh-fish | `KNOW_GROWTH_HEAD` | lib/persona.js | B1 dsh-fish |
| 99 | dsh-fish | `KNOW_GROWTH_RE` | lib/persona.js | B1 dsh-fish |
| 100 | dsh-fish | `KNOW_GROWTH_RE[1.3.0]` | lib/persona.js | B1 dsh-fish |
| 101 | dsh-fish | `HEARD_ANCHOR_SAID_RE` | lib/speechanchor.js | B1 dsh-fish |
| 102 | dsh-fish | `HEARD_ANCHOR_END_RE` | lib/speechanchor.js | B1 dsh-fish |
| 103 | dsh-fish | `HEARD_ANCHOR_SAID_RE@1.0.7` | lib/speechanchor.js | B1 dsh-fish |
| 104 | dsh-fish | `HEARD_ANCHOR_END_RE@1.0.7` | lib/speechanchor.js | B1 dsh-fish |
| 105 | dsh-fish | `deriveSelf 的 stageGate` | lib/derive.js | B1 dsh-fish |
| 106 | dsh-fish | `stageGate 的 gateStage` | lib/derive.js | B1 dsh-fish |
| 107 | dsh-onebot-qq | `'[引用]'` | lib/inbound.js, lib/cq.js | B2 dsh-onebot-qq |
| 108 | dsh-onebot-qq | `'[图片]'` | lib/cq.js | B2 dsh-onebot-qq |
| 109 | dsh-onebot-qq | `'[表情包:'` | lib/cq.js | B2 dsh-onebot-qq |
| 110 | dsh-onebot-qq | `parseMessage 的 stickerLabel` | lib/cq.js | B2 dsh-onebot-qq |
| 111 | dsh-onebot-qq | `MEM_USER_MESSAGE` | lib/chat.js | B2 dsh-onebot-qq |
| 112 | dsh-onebot-qq | `HEARD_ENVELOPE_RE` | lib/chat.js | B2 dsh-onebot-qq |
| 113 | dsh-onebot-qq | `HEARD_QQ_RE` | lib/chat.js | B2 dsh-onebot-qq |
| 114 | dsh-onebot-qq | `HEARD_AT_RE` | lib/cq.js | B2 dsh-onebot-qq |
| 115 | dsh-onebot-qq | `HEARD_INLINE_RE` | lib/cq.js | B2 dsh-onebot-qq |
| 116 | dsh-onebot-qq | `'[合并转发'` | lib/inbound.js, lib/cq.js | B2 dsh-onebot-qq |
| 117 | dsh-onebot-qq | `MediaStore 的 allowPrivateHosts` | lib/media.js | B2 dsh-onebot-qq |
| 118 | dsh-onebot-qq | `QQ_DM_CLOCK` | lib/chat.js | B2 dsh-onebot-qq |
| 119 | dsh-onebot-qq | `'OneBotNotConnectedError'` | lib/connection.js | B2 dsh-onebot-qq |
| 120 | dsh-onebot-qq | `'OneBot WebSocket not connected'` | lib/connection.js | B2 dsh-onebot-qq |
| 121 | dsh-onebot-qq | `'invalid chat target: '` | lib/outbound.js | B2 dsh-onebot-qq |
| 122 | dsh-onebot-qq | `retcode N（OneBot action failed）` | lib/connection.js | B2 dsh-onebot-qq |
| 123 | dsh-doubao-painter | `DOUBAO_PAINT_MARK` | lib/index.js | B5 dsh-doubao-painter |
| 124 | dsh-doubao-painter | `DOUBAO_STATUS_MARK` | lib/index.js | B5 dsh-doubao-painter |
| 125 | dsh-doubao-painter | `doubao_paint 参数名` | lib/index.js | B5 dsh-doubao-painter |
| 126 | dsh-doubao-painter | `DOUBAO_RESTART_SEEN` | lib/bridge.mjs | B5 dsh-doubao-painter |
| 127 | dsh-doubao-painter | `'没有开调试端口'` | lib/bridge.mjs | B5 dsh-doubao-painter |
| 128 | dsh-doubao-painter | `'找不到豆包主程序'` | lib/bridge.mjs | B5 dsh-doubao-painter |
| 129 | dsh-meme | `FISH_COMPANION_DEFAULT` | index.js | B3 dsh-meme |
| 130 | dsh-meme | `'dsh-expression:companion'` | index.js | B3 dsh-meme |
| 131 | dsh-meme | `send_meme 回执的形状` | memes.js | B3 dsh-meme |
| 132 | dsh-meme | `'情绪字典: '` | memes.js | B3 dsh-meme |
| 133 | dsh-memewiki | `MEMEWIKI_RULES` | lib/index.js | B4 dsh-memewiki |
| 134 | dsh-memewiki | `MEMEWIKI_MISS_RE` | lib/index.js | B4 dsh-memewiki |
| 135 | dsh-memewiki | `'[梗百科'` | lib/index.js | B4 dsh-memewiki |

## 文件

| # | 包 | 文件 | 用到的导出 | NOTICES |
|---|---|---|---|---|
| 1 | dsh-fish | `lib/wakewin.js` | enterWake, leaveWake | B1 dsh-fish |
| 2 | dsh-fish | `lib/store.js` | readEvents, appendEvent | B1 dsh-fish |
| 3 | dsh-fish | `lib/absence.js` | lastSeenAt | B1 dsh-fish |
| 4 | dsh-fish | `lib/derive.js` | deriveSelf | B1 dsh-fish |
| 5 | dsh-fish | `lib/settings.js` | loadConfig | B1 dsh-fish |
| 6 | dsh-fish | `lib/hear.js` | pickHearSentence, HEAR_EVERY | B1 dsh-fish |
| 7 | dsh-fish | `lib/derive.js` | envelopeOf, gateStageOf | B1 dsh-fish |
| 8 | dsh-fish | `lib/store.js` | rootDir | B1 dsh-fish |
| 9 | dsh-fish | `lib/recall.js` | registerRecall, renderRecall | B1 dsh-fish |
| 10 | dsh-fish | `lib/guard.js` | sanitizeForeign, looksLikeSecret | B1 dsh-fish |
| 11 | dsh-onebot-qq | `lib/bridge.js` | ChatBridge | B2 dsh-onebot-qq |
| 12 | dsh-onebot-qq | `lib/chat.js` | groupAllowed | B2 dsh-onebot-qq |
| 13 | dsh-onebot-qq | `lib/inbound.js` | normalizeOneBot11 | B2 dsh-onebot-qq |
| 14 | dsh-onebot-qq | `lib/cq.js` | parseMessage, cqUnescape | B2 dsh-onebot-qq |
| 15 | dsh-onebot-qq | `lib/media.js` | MediaStore | B2 dsh-onebot-qq |
| 16 | dsh-onebot-qq | `lib/connection.js` | OneBotConnection | B2 dsh-onebot-qq |
| 17 | dsh-meme | `memes` | （读数据文件的名字和字段） | B3 dsh-meme |
| 18 | dsh-meme | `memes/dafeiyu-001` | （读数据文件的名字和字段） | B3 dsh-meme |
| 19 | dsh-fish | `lib/home.js` | （读数据文件的名字和字段） | B1 dsh-fish |
| 20 | dsh-fish | `lib/outing.js` | （读数据文件的名字和字段） | B1 dsh-fish |
| 21 | dsh-onebot-qq | `lib/registry.js` | （读数据文件的名字和字段） | B2 dsh-onebot-qq |
| 22 | dsh-onebot-qq | `lib/index.js` | （读数据文件的名字和字段） | B2 dsh-onebot-qq |
| 23 | dsh-onebot-qq | `lib/chat.js` | （读数据文件的名字和字段） | B2 dsh-onebot-qq |

## 方法

| # | 包 | 文件 | 类 | 方法 / 字段 | NOTICES |
|---|---|---|---|---|---|
| 1 | dsh-onebot-qq | `lib/bridge.js` | `ChatBridge` | dispatchFollowup, steerMessage, onSessionEvent, sendToChat, prefixTurn | B2 dsh-onebot-qq |
| 2 | dsh-onebot-qq | `lib/bridge.js` | `ChatBridge` | processInbound, buildBody, expandQuote | B2 dsh-onebot-qq |
| 3 | dsh-onebot-qq | `lib/bridge.js` | `ChatBridge` | guardedConnectionCall, sendSegments | B2 dsh-onebot-qq |
| 4 | dsh-onebot-qq | `lib/bridge.js` | `ChatBridge` | deps（字段；读 deps.policy、deps.connection.selfId） | B2 dsh-onebot-qq |
| 5 | dsh-onebot-qq | `lib/connection.js` | `OneBotConnection` | onFrame（方法）, selfId（字段） | B2 dsh-onebot-qq |
| 6 | dsh-onebot-qq | `lib/media.js` | `MediaStore` | resolve | B2 dsh-onebot-qq |
| 7 | dsh-onebot-qq | `lib/bridge.js` | `ChatBridge` | onebot 自己还经原型走：ctx 包装 buildBody / expandQuote / dispatchFollowup，this.processInbound / onSessionEvent / steerMessage | B2 dsh-onebot-qq |
| 8 | dsh-onebot-qq | `lib/inbound.js` | `（无）` | this.ctx.buildBody / expandQuote / dispatchFollowup 的调用 | B2 dsh-onebot-qq |

## 表外照抄或逐字认的

锚点体检表只查上面五个包。下面这些不在表里，升对应的东西时要人看。

| 桥里的常量或做法 | 上游 | 照抄的是什么 | NOTICES |
|---|---|---|---|
| `MEM_RECALL_CONT_ONLY`、`memRecallTriggers` | nowledge-mem-deepseek-harness `src/recall.js` | 「只是让接着说」的正则、判断写法（缺省回忆触发词表 `MEM_RECALL_WORDS` 不照抄，运行时从装着的 `src/recall.js` 读 `DEFAULT_PROMPT_RECALL_PATTERN`，结果在 `status.memRecallWords`） | B6 |
| `QQ_PLAIN_HEAD_RE`、`QQ_PLAIN_INDENT` | dsh-onebot-qq `lib/chat.js` | 平常话写法的抬头正则（PLAIN_HEADER_RE）、两个全角空格的缩进（表里也有一行） | B2 |
| 昵称清洗 | dsh-onebot-qq `lib/chat.js` 的 sanitizeNickname | 规则照它（自己写的实现） | B2 |
| `WINCU_LOOK_RE`、`WINCU_NO_CAPTURE_RE`、`WINCU_OCR_LANG_RE`、`WINCU_SHOT_RE` | dsh-computer-use-win | 工具名、错误码前缀、文字识别缺语言的报错、截图文件名前缀 | B7 |
| `FISH_DROP_SECTIONS`、`FISH_DROP_CONTEXTS`、`subagent:identity` | DeepSeek Harness | 宿主自带段和运行时上下文的名字、子代理身份那一句 | B8 |
| `REPLIER_RULES`、回复器 user 模板的固定行、采样参数 | mai_replier 模型卡第 2.2、3 节 | 七条通用规则、固定行、尾部指令、采样参数 | B9 |
| 出站剥 `<acp …>` 标签、`acp_status` 等工具名、`decompress` 的写文件参数 | billion-context | 标签形状和工具 / 参数名 | B10 |
| `WATCH_TEXT` 换掉的工具说明 | dsh-watch-together | 只认工具名；换上去的说明是自己写的 | 二 |
| `STS_BLOCKED` 等动作名、事件名 | STS2-Agent | 只认 MCP 上的动作名和事件名 | 二 |
| B 站只走一个插件时认的工具名 | dsh-bili-humanism | 只认工具名 | 二 |
