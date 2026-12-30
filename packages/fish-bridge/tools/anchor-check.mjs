#!/usr/bin/env node
// anchor-check：升上游插件之前，查 fish-bridge 逐字认的上游原文、按路径读的内部文件和导出名、包装的原型方法，在新版里还在不在。
// 管的包：dsh-fish、dsh-onebot-qq、dsh-doubao-painter、dsh-meme、dsh-memewiki。
//
// 用法：
//   node anchor-check.mjs <桥文件> --profile <DSH 的 profile 目录> [--json <输出文件>]
//   node anchor-check.mjs <桥文件> [--fish <目录>] [--onebot <目录>] [--painter <目录>] [--meme <目录>] [--memewiki <目录>] [--json <输出文件>]
//   node anchor-check.mjs --find <一段字> [同上的目录参数]     只找这段字在各个包的哪个文件里（更新锚点表时用）
// --profile 给 DSH 的 profile 目录（里面有 node_modules），或者直接给那个 node_modules；各个包的目录照它拼
// （dsh-fish 照桥的找法：有 @ssamurias/dsh-fish 用它，否则 dsh-fish）。单独给的 --fish 等盖过 --profile 拼出来的。
// 都没给的包不猜任何缺省位置：dsh-fish、dsh-onebot-qq 算「包不在」；可选的三个（豆包、表情包、梗百科）没给、或给的 profile 里没装，
// 记「可选插件不在（不查）」、跳过（桥没有它们照常跑，认它们的那几处只在装了时才用得上）。
// 新版本还没装时，把解开的新包目录（npm pack 解出来的 package/）用 --fish 等传进来。
//
// 只读：桥文件和各个包都只读、只做静态检查（自带一个小的 JS 词法扫描，认字符串、模板、注释、正则字面量），不 import、不执行任何插件代码。
// --json 只写给出的那个文件：不许在 profile 目录、~/.dsh、~/.dsh-fish 下面，已经在的不覆盖（都退 2）。
// 这个文件也可以 import：导出锚点表（ANCHORS、FILES、METHODS、KNOWN_DEAD、NOT_CHECKED）和词法扫描的几个函数，import 时不跑检查。
//
// 查三类：
//   ① 桥照上游原文认的字面锚点：先看桥里这个常量还在不在、还在用（不在就「桥已不用」，跳过）；带正则的另给字面片段，片段必须还在桥的正则里
//      （不在就「表跟不上桥」：桥改了，这张表要跟着改）；再在上游包的指定文件里数这段字在字符串字面量里出现几次（注释里的不算）。
//      带叫法的正则（lbDynRe(() => String.raw`…${OWNER_ALT()}…`, flags)，桥按眼下认过的主人叫法现拼）按模板原文读，${…} 只当占位。
//      桥要整段逐字相同的多行锚点（陪伴段、梗百科规则、her_leave 两行）按上游的常量名把整段拼回来（'…' + '…'，或 [...].join('…')）再比；
//      拼不回来、或别的多行锚点整段找不到时才逐行找，逐行都在也只给「逐行在，拼法要人看」（退出码 2），不判「在」。
//      正则锚点除了字面片段，另有「附加检查」查正则真正卡住的那几段（模板的接法、函数里的那几个字），within 限定只数某个函数里的。
//   ② 桥 import 或按路径读的别的插件内部文件还在不在，要用的导出名还在不在；桥按路径读的别的插件的数据文件
//      （dsh-fish 的 home.json、outings.json，onebot 的 chat-sessions.json），上游还写不写这个文件名、桥读的字段还在不在。
//   ③ 桥替换或包装、或在实例上调用的别的插件原型方法、类字段还在不在（只看源码里有没有这个定义），
//      以及 onebot 自己还经不经这些原型方法（bridge.js 的 ctx 包装、inbound.js 的 this.ctx.xxx(…)）：只做源码里的子串 / 正则比较。
//   另外扫一遍桥里名字像锚点的顶层常量（…_SEEN / _MARK / _LINE …），表里没有也没列进「不查」的报「表里没有」。
// 宿主（DSH 本身）的服务方法不在这里查：DSH 是开源的，升 DSH 时按标签比源码。
//
// 几样细则：
//   - {T}：dsh-fish 1.0 起模板里指主人的地方写占位 {T}，出口按 owner.pronoun 填成 他 / 她 / TA。表里的锚点照上游原文写「他」，所以 dsh-fish 包里
//     字符串字面量里的 {T} 一律当「他」数（整段拼回来的也一样）。只靠这样才数到的锚点，桥那一侧还得认得出别的代称，否则报
//     「上游按代称填，桥只认「他」」（算进退出码 1）：字符串常量每一处用法所在的代码行都要经 fishSeenAs(常量, …)，
//     正则常量里要有一个选择组（…|…）同时列着 他、她、TA。
//   - since / before：只在某个版本起（since）或某个版本以前（before）才查的锚点（按包的 package.json 版本号前三段比，-local.N 这类后缀不看）。
//     不在范围里报「这一版还没有」「这一版已不出（桥留着给旧版）」，跳过、不算进退出码。版本号读不出来就照常查。
//   - bridgeHas（可选）：桥源码里要有的一段字；没有就跳过这一行（「桥已不用」），不报「表跟不上桥」。给只归新桥认的锚点用。
//
// 结论：在 / 没找到 / 换了文件，要看 / 逐行在，拼法要人看 / 已知死锚点 / 桥已不用 / 表跟不上桥 / 表里没有 / 上游已不出（桥是兜底）
//       / 上游按代称填，桥只认「他」（算 1）/ 这一版还没有、这一版已不出（桥留着给旧版）、可选插件不在（不查）（都跳过）
// 退出码：0 全部在（「已知死锚点」「桥已不用」「上游已不出」「可选插件不在」不算）；1 有「应该在却没找到」（含「换了文件，要看」、②③ 缺东西）；
//         2 没有 1 的情况，但要人看（「逐行在，拼法要人看」）或体检本身要更新（「表跟不上桥」「表里没有」），或 dsh-fish / dsh-onebot-qq「包不在」，或参数错、桥或包目录读不了。
// 表里的注释写桥这一侧怎么用这个锚点（第几条、哪个函数），不写行号：跑的时候报表里另给这一份桥里的实际行号。
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

// ---------------------------------------------------------------- 锚点表
// pkg：fish / onebot / painter / meme / memewiki
// bridge：桥这一侧怎么认
// { const: 'X' } 字符串常量 X 的值就是要在上游找的字（没给 frags 时）
// { const: 'X', frags: [...] } 常量 X（字符串或正则）；frags 是在上游找的字面片段，inBridge（缺省等于 frags）必须还出现在 X 的值 / 正则源码里
// { array: 'X', match: '…', frags? } 数组常量 X 里第一个元素含 match 的那一条（[from, to] 的 from）
// { literal: '…' } 桥里某个字符串字面量（写在函数里、没起常量名的）
// { text: '…' } 桥源码里的一段代码（属性名之类）
// files：上游包里应该出现的文件（相对包目录）；each: true 时每个文件都要有，缺省是这几个文件里有就行
// where：'str'（缺省，只数字符串字面量里的）或 'code'（数去掉注释和字符串以后的代码，查属性名用）
// optional：桥是兜底，上游不出也没事；只报不算
// within：只数上游这个函数体里的（function NAME(…) {、方法、const NAME = (…) => {）
// whole：{ name, cmp: 'equals' | 'includes', file? } 桥要整段逐字相同的：按上游常量名 name 把整段拼回来，相等 / 含桥这一段才算「在」
// extra：附加检查，每项 { str | code | raw | re, within?, file?, what }，都要 ≥1 次（file 缺省是 files 第一个）：
// str 字符串字面量里；code 代码里（去掉注释和字符串、不看空白）；raw 去掉注释的源码（查模板的接法）；re 正则，对去掉注释的源码
// 每条的注释写桥这一侧怎么用它（第几条、哪个函数），不写行号。
const ANCHORS = [
  // ---- dsh-fish：段名、事件名 ----
  // patchFishIdentity 找身份段
  { id: 'FISH_SECTION', pkg: 'fish', bridge: { const: 'FISH_SECTION' }, files: ['lib/identity.js'] },
  // patchFishIdentity 找叫醒段
  { id: 'FISH_WAKE_SECTION', pkg: 'fish', bridge: { const: 'FISH_WAKE_SECTION' }, files: ['lib/identity.js'] },
  // 第 66 条：1.1.3 起处境在 context fish:wake-now（identity.js WAKE_NOW_SECTION），fish:wake 段只剩 WAKE_HINT；桥认出 WAKE_HINT 原文就不动那一段
  { id: 'FISH_WAKE_NOW_CONTEXT', pkg: 'fish', bridge: { const: 'FISH_WAKE_NOW_CONTEXT' }, files: ['lib/identity.js'], since: '1.1.3', bridgeHas: 'const FISH_WAKE_NOW_OWN = ', extra: [{ raw: 'sp.context(', what: '处境是用 systemPrompt.context 登记的' }] },
  { id: 'FISH_WAKE_HINT', pkg: 'fish', bridge: { const: 'FISH_WAKE_HINT' }, files: ['lib/identity.js'], since: '1.1.3', bridgeHas: 'const FISH_WAKE_NOW_OWN = ' },
  // ctx.on('dsh-fish/busy')：dsh-fish 投递叫醒前问她忙不忙（第 27 条）
  { id: "'dsh-fish/busy'", pkg: 'fish', bridge: { literal: 'dsh-fish/busy' }, files: ['lib/scheduler.js'] },
  // ctx.on('dsh-fish/card')：弹卡前问一声（第 28 条，卡转到主人的 QQ）
  { id: "'dsh-fish/card'", pkg: 'fish', bridge: { literal: 'dsh-fish/card' }, files: ['lib/askinchat.js'] },
  // ctx.bail('dsh-fish/answer')：主人在 QQ 上答了卡，交回 dsh-fish
  { id: "'dsh-fish/answer'", pkg: 'fish', bridge: { literal: 'dsh-fish/answer' }, files: ['lib/index.js'] },
  // event.data.source.kind === 'fish-wake'：认 dsh-fish 的叫醒（第 27 条记 lastFishWakeAt）
  { id: "'fish-wake'（source.kind）", pkg: 'fish', bridge: { literal: 'fish-wake' }, files: ['lib/deliver.js', 'lib/scheduler.js'] },
  // 认 dsh-fish 直接追加进会话的便条（第 46 条）
  { id: 'FISH_NOTE_ID', pkg: 'fish', bridge: { const: 'FISH_NOTE_ID', frags: ['fish-note-'] }, files: ['lib/sessionnote.js'] },

  // ---- dsh-fish：叫醒段（fish:wake，第 25、44 条） ----
  // 换成 FISH_WAKE_TRUE
  { id: 'FISH_WAKE_SELF', pkg: 'fish', bridge: { const: 'FISH_WAKE_SELF' }, files: ['lib/scheduler.js'] },
  // 「你刚醒。」那一行（scheduler.js wake，1.0.1 起）。桥按整行认（fishWakeFresh），
  // 所以另查它是单独 push 进 parts 的一项、parts 按换行接
  {
    id: 'FISH_WAKE_FRESH',
    pkg: 'fish',
    bridge: { const: 'FISH_WAKE_FRESH' },
    files: ['lib/scheduler.js'],
    within: 'wake',
    since: '1.0.1',
    extra: [
      { raw: "parts.push('你刚醒。')", within: 'wake', what: '「你刚醒。」单独一项' },
      { raw: "parts.filter(Boolean).join('\\n')", within: 'wake', what: 'parts 按换行接（所以它自己占一行）' },
    ],
  },
  // FISH_WAKE_FIXES 第 1 项（dreamtable.js renderTable）；fishWakeTrue 用它
  { id: 'FISH_WAKE_FIXES[距你上次醒来]', pkg: 'fish', bridge: { array: 'FISH_WAKE_FIXES', match: '距你上次醒来', frags: ['距你上次醒来，隔了 ', ' 个小时。'] }, files: ['lib/dreamtable.js'] },
  // FISH_WAKE_FIXES 第 2 项（dreamtable.js renderTable）
  { id: 'FISH_WAKE_FIXES[几行字还摊在那儿]', pkg: 'fish', bridge: { array: 'FISH_WAKE_FIXES', match: '你写下的几行字还摊在那儿' }, files: ['lib/dreamtable.js'] },
  // FISH_WAKE_FIXES 第 3 项（proactive.js proactiveSection）
  { id: 'FISH_WAKE_FIXES[不是谁找你]', pkg: 'fish', bridge: { array: 'FISH_WAKE_FIXES', match: '这一轮不是谁找你' }, files: ['lib/proactive.js'] },
  // fishWakeDigest 认出这句才改那一行（scheduler.js browseDigestLine）
  { id: 'FISH_DIGEST_TAIL', pkg: 'fish', bridge: { const: 'FISH_DIGEST_TAIL' }, files: ['lib/scheduler.js'] },
  // 认不出 TAIL 时用它判 missed
  { id: 'FISH_DIGEST_HEAD', pkg: 'fish', bridge: { const: 'FISH_DIGEST_HEAD' }, files: ['lib/scheduler.js'] },
  // 行首那半句换成照实的说法。正则卡的是「又翻到了」+ 空格 + 一到十二个字 +「：」：
  // 上游是 browseDigestLine 里 `${head} ${countPhrase(…)}：`，head = '最近你自己又翻到了'，所以另查那个模板还是「${…} ${…}：」
  {
    id: 'FISH_DIGEST_LEAD',
    pkg: 'fish',
    bridge: { const: 'FISH_DIGEST_LEAD', frags: ['最近你自己又翻到了'], inBridge: ['最近你自己又翻到了 ', '：'] },
    files: ['lib/scheduler.js'],
    within: 'browseDigestLine',
    extra: [{ re: '\\$\\{\\s*[A-Za-z0-9_$]+\\s*\\} \\$\\{[^}]+\\}：', within: 'browseDigestLine', what: '模板里「${…} ${…}：」（又翻到了后面空一格，数字后面是全角冒号）' }],
    before: '1.1.4', // 1.1.4 起开头照实写三种（`${head}：`），桥走 context 时不换开头（第 66 条）
  },
  // 第 66 条：1.1.4 起另外两种开头（全是后台刷的、混着）；桥只用来在认不出最后那句时记 missed
  {
    id: 'FISH_DIGEST_HEAD_116',
    pkg: 'fish',
    bridge: { const: 'FISH_DIGEST_HEAD_116', frags: ['最近后台自动刷到了 ', '最近攒下了 '], inBridge: ['最近(?:', '后台自动刷到了|攒下了) '] },
    files: ['lib/scheduler.js'],
    within: 'browseDigestLine',
    since: '1.1.4',
    bridgeHas: 'const FISH_WAKE_NOW_OWN = ',
    extra: [{ raw: '`${head}：', within: 'browseDigestLine', what: '开头后面直接接全角冒号（三种开头共用一个模板）' }],
  },
  // 「没摆出来」换成「是一周以前的」
  { id: 'FISH_DIGEST_FOLD', pkg: 'fish', bridge: { const: 'FISH_DIGEST_FOLD', frags: ['（还有 ', ' 条更早的，没摆出来）'] }, files: ['lib/scheduler.js'] },
  // 有便条才加 FISH_NOTE_LABEL（note.js renderNotes 第一行「（压着N张便条）」）
  { id: 'FISH_NOTE_MARK', pkg: 'fish', bridge: { const: 'FISH_NOTE_MARK', frags: ['（压着', '张便条）'], inBridge: ['压着'] }, files: ['lib/note.js'] },
  // 第 51 条：1.0 起没写日子的便条轮着提，那一段的第一行（note.js renderNotes 末尾）；桥的同一条正则也认它
  { id: 'FISH_NOTE_MARK[没写日子的]', pkg: 'fish', bridge: { const: 'FISH_NOTE_MARK', frags: ['（便条里有一张没写日子的）'], inBridge: ['便条里有一张没写日子的'] }, files: ['lib/note.js'], within: 'renderNotes', since: '1.0.0', before: '1.0.7' },
  // 1.0.7 起这一行挪到 note.js wakeNotesOf（叫醒那一侧摆没写日子的便条），字没变，桥的 FISH_NOTE_MARK 照旧认
  { id: 'FISH_NOTE_MARK[没写日子的]@1.0.7', pkg: 'fish', bridge: { const: 'FISH_NOTE_MARK', frags: ['（便条里有一张没写日子的）'], inBridge: ['便条里有一张没写日子的'] }, files: ['lib/note.js'], within: 'wakeNotesOf', since: '1.0.7' },
  // 有约定才加 FISH_APPOINT_LABEL（appoint.js appointPrompt）。正则卡的是
  // 「你跟他约好的日子」紧接「就是今天 / 已经过了 N 天」再紧接「（日期），约的是：「」：片段只在 appointPrompt 里数，另查模板的接法
  {
    id: 'FISH_APPOINT_MARK',
    pkg: 'fish',
    bridge: { const: 'FISH_APPOINT_MARK', frags: ['你跟他约好的日子', '就是今天', '已经过了 ', '），约的是：「'], inBridge: ['你跟', '约好的日子', '就是今天', '已经过了 ', '），约的是：「'] },
    files: ['lib/appoint.js'],
    within: 'appointPrompt',
    extra: [
      { raw: '约好的日子${', within: 'appointPrompt', what: '「约好的日子」后面直接接「就是今天 / 已经过了…」' },
      { raw: '}（${', within: 'appointPrompt', what: '「就是今天 / 已经过了…」后面直接接「（日期」' },
    ],
  },

  // ---- dsh-fish：身份段（fish:identity）和 her_leave 工具说明（第 2、39、41、42、44 条） ----
  // 她看不到 bili_watch 时换成 FISH_RECALL_WATCH_TRUE（persona.js RECALL_BRIEF）
  // 第 51 条：1.0 的 RECALL_BRIEF 没有这一句了（桥留着给 dsh-fish 退回 0.9.9 用），只在 1.0 以前查
  { id: 'FISH_RECALL_WATCH', pkg: 'fish', bridge: { const: 'FISH_RECALL_WATCH' }, files: ['lib/persona.js'], before: '1.0.0' },
  // 去掉 her_say 那段（persona.js PROACTIVE_BRIEF）
  { id: 'FISH_SAY_BRIEF', pkg: 'fish', bridge: { const: 'FISH_SAY_BRIEF', frags: ['你有一个工具 her_say：', '不是工具坏了。'] }, files: ['lib/persona.js'] },
  // her_leave 工具说明（letter.js）、身份段（persona.js）：两处都要有
  { id: 'FISH_LEAVE_SEEN', pkg: 'fish', bridge: { const: 'FISH_LEAVE_SEEN' }, files: ['lib/persona.js', 'lib/letter.js'], each: true },
  // 两行连着认得出就整行换（persona.js LETTER_BRIEF 前两行，中间是换行）：
  // 按常量名把 LETTER_BRIEF（[…].join('\n')）整段拼回来，桥这段必须是它的一部分
  { id: 'FISH_LEAVE_LINES_SEEN', pkg: 'fish', bridge: { const: 'FISH_LEAVE_LINES_SEEN' }, files: ['lib/persona.js'], whole: { name: 'LETTER_BRIEF', cmp: 'includes' } },
  // 第三行（正好一处才换）
  { id: 'FISH_LEAVE_LINE3_SEEN', pkg: 'fish', bridge: { const: 'FISH_LEAVE_LINE3_SEEN' }, files: ['lib/persona.js'] },
  // her_leave 参数 text 的说明（letter.js）
  { id: 'FISH_LEAVE_PARAM_SEEN', pkg: 'fish', bridge: { const: 'FISH_LEAVE_PARAM_SEEN' }, files: ['lib/letter.js'] },
  // 第 67 条：工具说明、参数说明里指主人的那几小段（桥的 FISH_TOOL_OWNER 里带引号写着，{T} 是占位；上游字符串里的 {T} 这里当「他」数）
  { id: "FISH_TOOL_OWNER「到点会按{T}当时的答复」", pkg: 'fish', bridge: { text: "'到点会按{T}当时的答复'", frags: ["到点会按他当时的答复"] }, files: ["lib/ask.js"], bridgeHas: 'const FISH_TOOL_OWNER = ' },
  { id: "FISH_TOOL_OWNER「{T}答了之后，这条答复」", pkg: 'fish', bridge: { text: "'{T}答了之后，这条答复'", frags: ["他答了之后，这条答复"] }, files: ["lib/ask.js"], bridgeHas: 'const FISH_TOOL_OWNER = ' },
  { id: "FISH_TOOL_OWNER「或者{T}递过来的链接」", pkg: 'fish', bridge: { text: "'或者{T}递过来的链接'", frags: ["或者他递过来的链接"] }, files: ["lib/look.js"], bridgeHas: 'const FISH_TOOL_OWNER = ' },
  { id: "FISH_TOOL_OWNER「或{T}递过来的链接」", pkg: 'fish', bridge: { text: "'或{T}递过来的链接'", frags: ["或他递过来的链接"] }, files: ["lib/sub.js"], bridgeHas: 'const FISH_TOOL_OWNER = ' },
  { id: "FISH_TOOL_OWNER「如果是回{T}的某句话（{T}先提的）」", pkg: 'fish', bridge: { text: "'如果是回{T}的某句话（{T}先提的）'", frags: ["如果是回他的某句话（他先提的）"] }, files: ["lib/capture.js"], bridgeHas: 'const FISH_TOOL_OWNER = ' },
  { id: "FISH_TOOL_OWNER「分得清「{T}要求的」和」", pkg: 'fish', bridge: { text: "'分得清「{T}要求的」和'", frags: ["分得清「他要求的」和"] }, files: ["lib/capture.js"], bridgeHas: 'const FISH_TOOL_OWNER = ' },
  { id: "FISH_TOOL_OWNER「reunion={T}不在之后」", pkg: 'fish', bridge: { text: "'reunion={T}不在之后'", frags: ["reunion=他不在之后"] }, files: ["lib/capture.js"], bridgeHas: 'const FISH_TOOL_OWNER = ' },
  { id: "FISH_TOOL_OWNER「不是交给{T}看的」", pkg: 'fish', bridge: { text: "'不是交给{T}看的'", frags: ["不是交给他看的"] }, files: ["lib/capture.js"], bridgeHas: 'const FISH_TOOL_OWNER = ' },
  { id: "FISH_TOOL_OWNER「{T}提过的一件事」", pkg: 'fish', bridge: { text: "'{T}提过的一件事'", frags: ["他提过的一件事"] }, files: ["lib/capture.js"], before: '1.3.3', bridgeHas: 'const FISH_TOOL_OWNER = ' },
  { id: "FISH_TOOL_OWNER「如果是回{T}的某句话，」", pkg: 'fish', bridge: { text: "'如果是回{T}的某句话，'", frags: ["如果是回他的某句话，"] }, files: ["lib/capture.js"], bridgeHas: 'const FISH_TOOL_OWNER = ' },
  { id: "FISH_TOOL_OWNER「分得清是{T}要求的还是」", pkg: 'fish', bridge: { text: "'分得清是{T}要求的还是'", frags: ["分得清是他要求的还是"] }, files: ["lib/capture.js"], bridgeHas: 'const FISH_TOOL_OWNER = ' },
  { id: "FISH_TOOL_OWNER「你亲耳听到{T}说的」", pkg: 'fish', bridge: { text: "'你亲耳听到{T}说的'", frags: ["你亲耳听到他说的"] }, files: ["lib/capture.js"], since: '1.1.4', bridgeHas: 'const FISH_TOOL_OWNER = ' },
  { id: "FISH_TOOL_OWNER「别人转述{T}的话」", pkg: 'fish', bridge: { text: "'别人转述{T}的话'", frags: ["别人转述他的话"] }, files: ["lib/capture.js"], since: '1.1.4', bridgeHas: 'const FISH_TOOL_OWNER = ' },
  { id: "FISH_TOOL_OWNER「跟{T}约一件具体的事」", pkg: 'fish', bridge: { text: "'跟{T}约一件具体的事'", frags: ["跟他约一件具体的事"] }, files: ["lib/appoint.js"], bridgeHas: 'const FISH_TOOL_OWNER = ' },
  { id: "FISH_TOOL_OWNER「{T}想看自己会去看」", pkg: 'fish', bridge: { text: "'{T}想看自己会去看'", frags: ["他想看自己会去看"] }, files: ["lib/make.js"], bridgeHas: 'const FISH_TOOL_OWNER = ' },
  { id: "FISH_TOOL_OWNER「等{T}回话」", pkg: 'fish', bridge: { text: "'等{T}回话'", frags: ["等他回话"] }, files: ["lib/note.js"], bridgeHas: 'const FISH_TOOL_OWNER = ' },
  { id: "FISH_TOOL_OWNER「{T}提过的朋友」", pkg: 'fish', bridge: { text: "'{T}提过的朋友'", frags: ["他提过的朋友"] }, files: ["lib/herperson.js"], since: '1.1.4', bridgeHas: 'const FISH_TOOL_OWNER = ' },
  { id: "FISH_TOOL_OWNER「第一行永远是{T}本人，写着你现在怎么叫{T}）」", pkg: 'fish', bridge: { text: "'第一行永远是{T}本人，写着你现在怎么叫{T}）'", frags: ["第一行永远是他本人，写着你现在怎么叫他）"] }, files: ["lib/herperson.js"], since: '1.1.7', optional: true, bridgeHas: 'const FISH_TOOL_OWNER = ' },
  { id: "FISH_TOOL_OWNER「比如「{T}的朋友，嘴硬」」", pkg: 'fish', bridge: { text: "'比如「{T}的朋友，嘴硬」'", frags: ["比如「他的朋友，嘴硬」"] }, files: ["lib/herperson.js"], since: '1.1.4', bridgeHas: 'const FISH_TOOL_OWNER = ' },
  { id: "FISH_TOOL_OWNER「heard（{T}对你说的话）」", pkg: 'fish', bridge: { text: "'heard（{T}对你说的话）'", frags: ["heard（他对你说的话）"] }, files: ["lib/recall.js"], since: '1.1.4', bridgeHas: 'const FISH_TOOL_OWNER = ' },
  { id: "FISH_TOOL_OWNER「answer（{T}回你的话）」", pkg: 'fish', bridge: { text: "'answer（{T}回你的话）'", frags: ["answer（他回你的话）"] }, files: ["lib/recall.js"], since: '1.1.4', bridgeHas: 'const FISH_TOOL_OWNER = ' },
  { id: "FISH_TOOL_OWNER「要让{T}在对话里看见」", pkg: 'fish', bridge: { text: "'要让{T}在对话里看见'", frags: ["要让他在对话里看见"] }, files: ["lib/proactive.js"], bridgeHas: 'const FISH_TOOL_OWNER = ' },
  // 第 67 条：her_person 回给她的那几处写成 {T} 时（dsh-fish 一处还没进上游的改动；上游 1.1.7 写的是「你本人」「除了你」，桥认不出、不动）
  { id: 'PERSON_OWNER_HEAD_RE', pkg: 'fish', bridge: { const: 'PERSON_OWNER_HEAD_RE', frags: ["除了他，你现在还"], inBridge: ["^除了(?:他|她|TA)，你现在还"] }, files: ['lib/herperson.js'], since: '1.1.7', optional: true, bridgeHas: 'const FISH_TOOL_OWNER = ', },
  { id: 'PERSON_OWNER_ROW_RE', pkg: 'fish', bridge: { const: 'PERSON_OWNER_ROW_RE', frags: ["（他本人）"], inBridge: ["（(?:他|她|TA)本人）"] }, files: ['lib/herperson.js'], since: '1.1.7', optional: true, bridgeHas: 'const FISH_TOOL_OWNER = ',
    extra: [{ raw: '`- ${ownerName}（{T}本人）`', what: '第一行是「- 称呼（{T}本人）」' }, { raw: "const ownerName = call || '{T}'", what: '没起称呼时那一行写 {T}' }] },
  { id: 'PERSON_OWNER_SELF_RE', pkg: 'fish', bridge: { const: 'PERSON_OWNER_SELF_RE', frags: ["这一行说的是他本人，"], inBridge: ["^这一行说的是(?:他|她|TA)本人，"] }, files: ['lib/herperson.js'], since: '1.1.7', optional: true, bridgeHas: 'const FISH_TOOL_OWNER = ', },
  { id: 'PERSON_OWNER_CALL_RE', pkg: 'fish', bridge: { const: 'PERSON_OWNER_CALL_RE', frags: ["你想怎么叫他，下次直接叫就行。"], inBridge: ["你想怎么叫(?:他|她|TA)，下次直接叫就行。"] }, files: ['lib/herperson.js'], since: '1.1.7', optional: true, bridgeHas: 'const FISH_TOOL_OWNER = ', },
  // bili_watch 那行换成 FISH_VISUAL_LINE 或去掉
  { id: 'FISH_WATCH_LINE', pkg: 'fish', bridge: { const: 'FISH_WATCH_LINE', frags: ['另有一个 bili_watch'] }, files: ['lib/persona.js'] },
  // 放行名单那句换成主人放行的、她真看得见的（正则从「另外，」开头认）
  { id: 'FISH_ALLOW_LINE', pkg: 'fish', bridge: { const: 'FISH_ALLOW_LINE', frags: ['另外，他还放行了这几样：', '。它们也在你手边。'], inBridge: ['另外，', '还放行了这几样：', '。它们也在你手边。'] }, files: ['lib/persona.js'], before: '1.2.0' },
  // 1.2.0 起 toolBrief 写「另外，{T}还给了这几样：…。它们也在你手边。」（带处境句的那几样另起「- 名字：一句话」）
  { id: 'FISH_ALLOW_LINE[1.2.0]', pkg: 'fish', bridge: { const: 'FISH_ALLOW_LINE', frags: ['另外，他还给了这几样：', '。它们也在你手边。'], inBridge: ['另外，', '还给了这几样：', '。它们也在你手边。'] }, files: ['lib/persona.js'], within: 'toolBrief', since: '1.2.0', bridgeHas: '还给了这几样：' },
  // bili_look 的说明（browse.js LOOK_BRIEF）换成 lookBrief(visible)
  { id: 'FISH_LOOK_BRIEF', pkg: 'fish', bridge: { const: 'FISH_LOOK_BRIEF', frags: ['你还有一个工具 bili_look，', '你不用它也可以。'] }, files: ['lib/browse.js'] },
  // bili_speak 看不到时去掉 WATCH_RULE 末尾两句（browse.js）
  { id: 'FISH_SPEAK_UNDER', pkg: 'fish', bridge: { const: 'FISH_SPEAK_UNDER', frags: ['看了之后想说什么，就在那一条下面说', '没看过的不去说'] }, files: ['lib/browse.js'] },

  // ---- dsh-fish：便条（第 46 条） ----
  // 认 dsh-fish 自己写的交接句（outing.js、possess.js、say.js），认不出的便条按别人的话算（认不出只会更严）
  {
    id: 'FISH_NOTE_OWN',
    pkg: 'fish',
    bridge: { const: 'FISH_NOTE_OWN', frags: ['这趟里我不认这几条', ' 条，我一条都不收。', '这趟我一条都不收。', '（刚才那间房（', '（出门结束了：', '（大肥鱼回去了，'], inBridge: ['这趟里我不认这几条', ' 条，我一条都不收。', '这趟我一条都不收。', '（刚才那间房（', '（出门结束了：', '（大肥鱼回去了，'] },
    files: ['lib/outing.js', 'lib/say.js', 'lib/possess.js'],
  },
  // 只用来分开计数（status.fishNotes 里 B 站那一类），门不看它（at.js renderMentions、comment.js renderReplies）
  { id: 'FISH_NOTE_BILI', pkg: 'fish', bridge: { const: 'FISH_NOTE_BILI', frags: ['在 B 站 @ 你了', '在你下面说话了'] }, files: ['lib/at.js', 'lib/comment.js'] },

  // ---- dsh-fish：第 51 条（dsh-fish 1.0 起）----
  // 1.0 身份段「我手上有什么」里新加的 bili_sub 那一行（persona.js toolBrief）：她看不到 bili_sub 时去掉
  { id: 'FISH_SUB_LINE', pkg: 'fish', bridge: { const: 'FISH_SUB_LINE', frags: ['还有一个 bili_sub'] }, files: ['lib/persona.js'], since: '1.0.0' },
  // bili_sub 进 HIDDEN：上游的工具注册名（sub.js registerSub）
  { id: "'bili_sub'（HIDDEN 里的工具名）", pkg: 'fish', bridge: { text: "'bili_sub'" }, frags: ['bili_sub'], files: ['lib/sub.js'], since: '1.0.0', extra: [{ raw: "name: 'bili_sub'", what: '工具注册名是 bili_sub' }] },
  // fish:tools 段名（identity.js TOOLS_SECTION）
  { id: 'FISH_TOOLS_SECTION', pkg: 'fish', bridge: { const: 'FISH_TOOLS_SECTION' }, files: ['lib/identity.js'] },
  // fish:tools 末尾那段（restrict.js foldedRecallNote），桥逐字认、整段去掉：四行都要在；identity.js 用空一行把它接在工具面后面、排在最后；行与行之间是换行
  {
    id: 'FISH_FOLD_NOTE',
    pkg: 'fish',
    bridge: {
      const: 'FISH_FOLD_NOTE',
      frags: ['很久以前的对话太长，会被压成摘要——那时候的原话就不在眼前了。想翻的话：', '先用 search_context 搜（几个词就够，别写成一句话），它把相关的那几块摘要找出来；', '要读原话，再用 decompress 把那一段取回来——搜到的是摘要，不是我当时说的那句。', '搜不到不等于没发生过：可能那块只是没被压过，也可能词没对上，换个说法再试。'],
    },
    files: ['lib/restrict.js'],
    within: 'foldedRecallNote',
    since: '1.0.0',
    extra: [
      { raw: "foldedRecallNote(agent)].filter(Boolean).join('\\n\\n')", file: 'lib/identity.js', what: 'fish:tools 是「工具面」和这一段空一行接上，这一段在最后' },
      { raw: "lines.join('\\n')", within: 'foldedRecallNote', what: '这一段一行一句，换行接' },
    ],
  },
  // fish:beliefs 段名（identity.js BELIEFS_SECTION，0.8.9 起就有）：钩子先后反过来时桥在这一段里也换 her_leave 那几处
  { id: 'FISH_BELIEFS_SECTION', pkg: 'fish', bridge: { const: 'FISH_BELIEFS_SECTION' }, files: ['lib/identity.js'] },
  // fish:catalog 段名（identity.js CATALOG_SECTION）和那一句的后半（selfdoc.js catalogOf），1.0.2 起；看得见 qq_history 时桥换后半句
  { id: 'FISH_CATALOG_SECTION', pkg: 'fish', bridge: { const: 'FISH_CATALOG_SECTION' }, files: ['lib/identity.js'], since: '1.0.2' },
  { id: 'FISH_CATALOG_TAIL', pkg: 'fish', bridge: { const: 'FISH_CATALOG_TAIL' }, files: ['lib/selfdoc.js'], within: 'catalogOf', since: '1.0.2' },
  // 她 home 里的 RULES.md 能读不能写（selfdoc.js rulesFilePath：dsh-fish 根目录下 home 目录里的 RULES.md，1.0.2 起）
  { id: "'RULES.md'（能读不能写）", pkg: 'fish', bridge: { literal: 'RULES.md' }, files: ['lib/selfdoc.js'], since: '1.0.2', extra: [{ raw: "'home', 'RULES.md'", within: 'rulesFilePath', what: '在她 home 里' }] },
  // 第 64 条：她 home 里的 她认识的人.md 能读不能写（peopledoc.js peopleDocPath，1.1.0 起）
  { id: "'她认识的人.md'（能读不能写）", pkg: 'fish', bridge: { literal: '她认识的人.md' }, files: ['lib/peopledoc.js'], since: '1.1.0' },
  // 第 63 条：onebot 0.11.1 起的自然语言抬头写法与引用前缀
  { id: 'QQ_PLAIN_HEAD_RE', pkg: 'onebot', bridge: { const: 'QQ_PLAIN_HEAD_RE', frags: ['私聊你', '在群里说', '在群里@了你', '，这条编号 '], inBridge: ['私聊你', '在群里说', '在群里@了你', '，这条编号 '] }, files: ['lib/chat.js'], since: '0.11.1' },

  // ---- dsh-fish：第 48 条（heard）----
  // her_recall 的结果里 heard 写死的「他说：」「他在群里说：」（recall.js labelled），桥换成「<主人的叫法>说：」「<主人的叫法>在群里说：」；
  // 另查 renderRecall 的行格式（「｜」后面接 body，行尾是「（id）」）和改口关系行的那几个词（relationLines）
  {
    id: 'RECALL_HEARD_RE',
    pkg: 'fish',
    bridge: { const: 'RECALL_HEARD_RE', frags: ['他说：', '他在群里说：'], inBridge: ['说：', '在群里说：', '这句改的是', '后来你改过这句，改说'] },
    files: ['lib/recall.js'],
    within: 'labelled',
    before: '1.2.0',
    extra: [
      { raw: '｜${body}${mark}', within: 'renderRecall', what: '列表行「- 日期｜」后面直接接 body，行尾接（id）' },
      { str: '这句改的是', within: 'relationLines', what: '改口关系行的词' },
      { str: '，改说：', within: 'relationLines', what: '改口关系行「后来你改过这句，改说：」' },
    ],
  },
  // 1.2.0 起 labelled 先拼 who（'{T}说' / '{T}在群里说'），带 relay 记号的那句再接「（转来的）」，最后接「：」
  {
    id: 'RECALL_HEARD_RE[1.2.0]',
    pkg: 'fish',
    bridge: { const: 'RECALL_HEARD_RE', frags: ['他说', '他在群里说', '（转来的）'], inBridge: ['说：', '在群里说：', '说（转来的）：', '在群里说（转来的）：'] },
    files: ['lib/recall.js'],
    within: 'labelled',
    since: '1.2.0',
    bridgeHas: '说（转来的）：',
    extra: [
      { raw: "`${who}${relay ? '（转来的）' : ''}：${text}`", within: 'labelled', what: 'who + 可选「（转来的）」+「：」+ 正文' },
      { str: '这句改的是', within: 'relationLines', what: '改口关系行的词' },
      { str: '，改说：', within: 'relationLines', what: '改口关系行「后来你改过这句，改说：」' },
    ],
  },
  // 第 66 条：1.1.5 起列表行在（id）后面接来路「｜亲见 / 转述 / 我推的 / 自记 / 未验」（recall.js sourceTagOf，renderRecall 里 `｜${r.sourceTag}`）；
  // 桥的 RECALL_HEARD_RE、行尾 id、第 53 条切行尾都认它
  {
    id: 'RECALL_HEARD_RE[来路]',
    pkg: 'fish',
    bridge: { const: 'RECALL_HEARD_RE', frags: ['亲见', '转述', '我推的', '自记', '未验'], inBridge: ['｜(?:亲见|转述|我推的|自记|未验)'] },
    files: ['lib/recall.js'],
    within: 'sourceTagOf',
    since: '1.1.5',
    before: '1.2.0',
    bridgeHas: 'const FISH_WAKE_NOW_OWN = ',
    extra: [
      { raw: '｜${body}${mark}${sourceTag}', within: 'renderRecall', what: '列表行（id）后面接来路' },
      { raw: '`｜${r.sourceTag}`', within: 'renderRecall', what: '来路前面是全角竖线' },
    ],
  },
  // 1.2.0 起（id）后面是两栏「｜记法：…」「｜来路：…」（recall.js recordTagOf / sourceTagOf，各自可能没有），「我推的」「自记」不再出；
  // 桥的 RECALL_HEARD_RE、行尾 id、RECALL_HEARD_EXCERPT_RE、第 53 条切行尾（RECALL_SRC_TAG_RE）都认它
  {
    id: 'RECALL_HEARD_RE[记法来路]',
    pkg: 'fish',
    bridge: { const: 'RECALL_HEARD_RE', frags: ['亲见', '转述', '未验'], inBridge: ['｜记法：', '｜来路：'] },
    files: ['lib/recall.js'],
    within: 'sourceTagOf',
    since: '1.2.0',
    bridgeHas: '｜记法：',
    extra: [
      { raw: '｜${body}${mark}${recordTag}${sourceTag}', within: 'renderRecall', what: '列表行（id）后面接记法、来路两栏' },
      { raw: '`｜记法：${r.recordTag}`', within: 'renderRecall', what: '记法前面是「｜记法：」' },
      { raw: '`｜来路：${r.sourceTag}`', within: 'renderRecall', what: '来路前面是「｜来路：」' },
    ],
  },
  // 1.3.0 起带词翻找（有 query、不是 brief、不是时间线）的列表行在记法、来路后面多一栏「｜覆盖 N%」（renderRecall 的 covTag）；
  // 第 53 条先切它（RECALL_COVER_RE），第 48 条 RECALL_HEARD_RE、行尾 id、RECALL_HEARD_EXCERPT_RE 也认它
  {
    id: 'RECALL_COVER_RE',
    pkg: 'fish',
    bridge: { const: 'RECALL_COVER_RE', frags: ['｜覆盖 '] },
    files: ['lib/recall.js'],
    within: 'renderRecall',
    since: '1.3.0',
    extra: [
      { raw: '${recordTag}${sourceTag}${covTag}`', within: 'renderRecall', what: '覆盖率接在记法、来路后面，是列表行最后一栏' },
      { raw: '`｜覆盖 ${r.coverage}%`', within: 'renderRecall', what: '写法是「｜覆盖 N%」' },
    ],
  },
  // 第 66 条：1.1.5 起 heard 截过时（id）前面多一句（recall.js HEARD_EXCERPT_MARK），桥随 heard 那一行换成主人的叫法
  { id: 'RECALL_HEARD_EXCERPT_RE', pkg: 'fish', bridge: { const: 'RECALL_HEARD_EXCERPT_RE', frags: ['（只记了他当时那句话的开头这一段）'], inBridge: ['（只记了', '当时那句话的开头这一段）'] }, files: ['lib/recall.js'], since: '1.1.5', bridgeHas: 'const FISH_WAKE_NOW_OWN = ', extra: [{ raw: 'body += HEARD_EXCERPT_MARK', within: 'renderRecall', what: '接在 body 末尾（（id）前面）' }] },
  // 第 66 条：1.1.5 起结果第二行的来源计数（recall.js sourceTally），桥把那个代称换成主人的叫法（不看 id）
  {
    id: 'RECALL_TALLY_RE',
    pkg: 'fish',
    bridge: { const: 'RECALL_TALLY_RE', frags: ['（这次摆出来的：'], inBridge: ['（这次摆出来的：你说的 ', '说的 (\\d+) 条', '、别的 '] },
    files: ['lib/recall.js'],
    within: 'sourceTally',
    since: '1.1.5',
    bridgeHas: 'const FISH_WAKE_NOW_OWN = ',
    extra: [
      { raw: '`你说的 ${mine} 条`, `{T}说的 ${his} 条`', within: 'sourceTally', what: '「你说的 N 条、{T}说的 M 条」' },
      { raw: '`别的 ${other} 条`', within: 'sourceTally', what: '有别的才加「、别的 K 条」' },
      { raw: '`（这次摆出来的：${bits.join(\'、\')}。）`', within: 'sourceTally', what: '顿号连起来、句号收尾' },
    ],
  },
  // 1.0.2 起 heard 的短状态句带 re，renderRecall 在 heard 那一行下面多两种接续行，
  // 「  接的是{T}说过的「…」（日期）」「  日期 钟点，{T}后来接着说：…」；桥（heardRecallRelabel）只在上面那条列表行是 heard 时换成主人的叫法
  {
    id: 'RECALL_HEARD_LINK_RE',
    pkg: 'fish',
    bridge: { const: 'RECALL_HEARD_LINK_RE', frags: ['接的是他说过的「', '他后来接着说：'], inBridge: ['接的是', '说过的「', '后来接着说：'] },
    files: ['lib/recall.js'],
    within: 'renderRecall',
    since: '1.0.2',
    extra: [{ raw: '${at2}{T}后来接着说：', within: 'renderRecall', what: '「后来接着说」前面是可省的「日期 钟点，」' }],
  },
  // 身份段里两段按代称填的、指主人的字，桥在系统提示一侧换成主人的叫法（heardIdentityFix）。
  // 冲突那段（persona.js buildSections，derive.js conflicts）：标题、下面主人那一行「- {T} M 月 D 日说：「…」」（日期可能是空的）
  {
    id: 'HEARD_CONFLICT_RE',
    pkg: 'fish',
    bridge: { const: 'HEARD_CONFLICT_RE', frags: ['## 他说过的话，和你的判断'], inBridge: ['说过的话，和你的判断'] },
    files: ['lib/persona.js'],
    within: 'buildSections',
    since: '1.0.0',
  },
  {
    id: 'HEARD_CONFLICT_SAID_RE',
    pkg: 'fish',
    bridge: { const: 'HEARD_CONFLICT_SAID_RE', frags: ['说：「'], inBridge: ['说：「', ' 月 ', ' 日'] },
    files: ['lib/persona.js'],
    within: 'buildSections',
    since: '1.0.0',
    extra: [
      { raw: '`- {T} ${md(c.heardAt)}说：「${cut(c.heardText)}」`', within: 'buildSections', what: '主人那一行是「- {T} 日期说：「原话」」' },
      { raw: '`${t.getMonth() + 1} 月 ${t.getDate()} 日`', within: 'buildSections', what: '日期写成「M 月 D 日」' },
      { raw: '`- 你 ${md(c.beliefAt)}说：「${cut(c.beliefText)}」`', within: 'buildSections', what: '她那一行以「- 你 」开头（桥不动它）' },
    ],
  },
  // chat.anchor 那段（speechanchor.js anchorSection，personaLine 末尾）：标题、规矩那句、「最近几天能引的有：」下面主人的那几行「- {T} M 月 D 日说过：「…」」、结尾那句
  { id: 'HEARD_ANCHOR_RE', pkg: 'fish', bridge: { const: 'HEARD_ANCHOR_RE', frags: ['## 关于把话说到具体处'] }, files: ['lib/speechanchor.js'], within: 'anchorSection', since: '1.0.0' },
  {
    id: 'HEARD_ANCHOR_RULE_RE',
    pkg: 'fish',
    bridge: { const: 'HEARD_ANCHOR_RULE_RE', frags: ['他私下跟你说话的时候：能挂到具体一句上就挂——他刚说的那句、你以前说过的、你看过的那条。'], inBridge: ['私下跟你说话的时候：能挂到具体一句上就挂——', '刚说的那句、你以前说过的、你看过的那条。'] },
    files: ['lib/speechanchor.js'],
    within: 'anchorSection',
    since: '1.0.0',
  },
  // 1.0.7 起 anchorSection 换了列表抬头和结尾句、她自己的话另起「你自己认领过的：」一节；桥两代都认（heardIdentityFix），
  // 1.0.0–1.0.6 那几样查到 1.0.7 以前，1.0.7 起的另有带 @1.0.7 的几行。这一段只在 dsh-fish 的 chat.anchor 开着时出现
  { id: 'HEARD_ANCHOR_LIST_RE', pkg: 'fish', bridge: { const: 'HEARD_ANCHOR_LIST_RE', frags: ['最近几天能引的有：'], inBridge: ['最近几天能引的有', '：$'] }, files: ['lib/speechanchor.js'], within: 'anchorSection', since: '1.0.0', before: '1.0.7' },
  { id: 'HEARD_ANCHOR_LIST_RE@1.0.7', pkg: 'fish', bridge: { const: 'HEARD_ANCHOR_LIST_RE', frags: ['最近能引到的：'], inBridge: ['最近能引到的', '：$'] }, files: ['lib/speechanchor.js'], within: 'anchorSection', since: '1.0.7' },
  // 1.0.7 起她自己认领过的话单列一节，这一行起主人那几行的列表就完了（桥不动这一节）
  { id: 'HEARD_ANCHOR_OWN_RE', pkg: 'fish', bridge: { const: 'HEARD_ANCHOR_OWN_RE', frags: ['你自己认领过的：'] }, files: ['lib/speechanchor.js'], within: 'anchorSection', since: '1.0.7' },
  // 第 61 条：dsh-fish 1.0.9 身份段新加的「## 你认识的{T}」（1.0.9 在 persona.js buildSections，1.1.0 起挪到 lib/people.js peopleSection / ownerLines）和 growth_commit 那句（toolBrief），
  // 桥在系统提示一侧换成主人的叫法、去掉「第一次说话」那一行（knowIdentityFix）。这一节到空行或下一个「## 」为止，每一行都得是认得的四种之一
  { id: 'KNOW_HEAD_RE', pkg: 'fish', bridge: { const: 'KNOW_HEAD_RE', frags: ['## 你认识的他'], inBridge: ['## 你认识的'] }, files: ['lib/persona.js'], within: 'buildSections', since: '1.0.9', before: '1.1.0' },
  {
    id: 'KNOW_HEAD_RE@1.1.0',
    pkg: 'fish',
    bridge: { const: 'KNOW_HEAD_RE', frags: ['## 你认识的'], inBridge: ['## 你认识的'] },
    files: ['lib/people.js'],
    within: 'peopleSection',
    since: '1.1.0',
    extra: [{ raw: '`## 你认识的${call || \'{T}\'}`', within: 'peopleSection', what: '标题写「## 你认识的<称呼或{T}>」' }],
  },
  {
    id: 'KNOW_FIRST_RE',
    pkg: 'fish',
    bridge: { const: 'KNOW_FIRST_RE', frags: ['- 第一次说话：'], inBridge: ['- 第一次说话：', ' 月 ', ' 日', '，到今天第 ', ' 天'] },
    files: ['lib/persona.js'],
    within: 'buildSections',
    since: '1.0.9',
    before: '1.1.0',
    extra: [
      { raw: '`- 第一次说话：${first}，到今天第 ${days} 天`', within: 'buildSections', what: '带天数的那一行' },
      { raw: '`- 第一次说话：${first}`', within: 'buildSections', what: '不带天数的那一行' },
      { raw: '`${t.getMonth() + 1} 月 ${t.getDate()} 日`', within: 'buildSections', what: '日期写成「M 月 D 日」' },
    ],
  },
  {
    id: 'KNOW_FIRST_RE@1.1.0',
    pkg: 'fish',
    bridge: { const: 'KNOW_FIRST_RE', frags: ['- 第一次说话：'], inBridge: ['- 第一次说话：', ' 月 ', ' 日', '，到今天第 ', ' 天'] },
    files: ['lib/people.js'],
    within: 'ownerLines',
    since: '1.1.0',
    extra: [
      { raw: '`- 第一次说话：${md}，到今天第 ${day} 天`', within: 'ownerLines', what: '带天数的那一行' },
      { raw: '`- 第一次说话：${md}`', within: 'ownerLines', what: '不带天数的那一行' },
      { raw: '`${t.getMonth() + 1} 月 ${t.getDate()} 日`', within: 'monthDay', what: '日期写成「M 月 D 日」' },
    ],
  },
  { id: 'KNOW_HEARD_RE', pkg: 'fish', bridge: { const: 'KNOW_HEARD_RE', frags: ['- 你记着他说过的一句：「'], inBridge: ['- 你记着', '说过的一句：「'] }, files: ['lib/persona.js'], within: 'buildSections', since: '1.0.9', before: '1.1.0' },
  { id: 'KNOW_HEARD_RE@1.1.0', pkg: 'fish', bridge: { const: 'KNOW_HEARD_RE', frags: ['- 你记着他说过的一句：「'], inBridge: ['- 你记着', '说过的一句：「'] }, files: ['lib/people.js'], within: 'ownerLines', since: '1.1.0' },
  {
    id: 'KNOW_SAY_RE',
    pkg: 'fish',
    bridge: { const: 'KNOW_SAY_RE', frags: ['你对他有过一句准话'], inBridge: ['- 你对', '有过一句准话：「'] },
    files: ['lib/persona.js'],
    within: 'buildSections',
    since: '1.0.9',
    before: '1.1.0',
    extra: [{ raw: "`- ${isGuess(last.text) ? '你猜过' : '你对{T}有过一句准话'}：「${say}」`", within: 'buildSections', what: '准话 / 猜过那一行是「- X：「原话」」' }],
  },
  {
    id: 'KNOW_SAY_RE@1.1.0',
    pkg: 'fish',
    bridge: { const: 'KNOW_SAY_RE', frags: ['你对他有过一句准话'], inBridge: ['- 你对', '有过一句准话：「'] },
    files: ['lib/people.js'],
    within: 'ownerLines',
    since: '1.1.0',
    extra: [{ raw: "`- ${last.guess ? '你猜过' : '你对{T}有过一句准话'}：「${clip(last.text, 40)}」`", within: 'ownerLines', what: '准话 / 猜过那一行是「- X：「原话」」' }],
  },
  { id: 'KNOW_GUESS_RE', pkg: 'fish', bridge: { const: 'KNOW_GUESS_RE', frags: ['你猜过'], inBridge: ['- 你猜过：「'] }, files: ['lib/persona.js'], within: 'buildSections', since: '1.0.9', before: '1.1.0' },
  { id: 'KNOW_GUESS_RE@1.1.0', pkg: 'fish', bridge: { const: 'KNOW_GUESS_RE', frags: ['你猜过'], inBridge: ['- 你猜过：「'] }, files: ['lib/people.js'], within: 'ownerLines', since: '1.1.0' },
  { id: 'KNOW_GROWTH_HEAD', pkg: 'fish', bridge: { const: 'KNOW_GROWTH_HEAD' }, files: ['lib/persona.js'], within: 'toolBrief' },
  { id: 'KNOW_GROWTH_RE', pkg: 'fish', bridge: { const: 'KNOW_GROWTH_RE', frags: ['——对某人的一句准话、你看着他老那样的地方、'], inBridge: ['——对某人的一句准话、你看着', '老那样的地方、'] }, files: ['lib/persona.js'], within: 'toolBrief', since: '1.0.9', before: '1.3.0' },
  // 1.3.0 起 toolBrief 把那句改写成「——对某人的准话、看着{T}老那样、没把握的猜，」，指主人的还是 {T}
  { id: 'KNOW_GROWTH_RE[1.3.0]', pkg: 'fish', bridge: { const: 'KNOW_GROWTH_RE_130', frags: ['——对某人的准话、看着他老那样、'], inBridge: ['——对某人的准话、看着', '老那样、'] }, files: ['lib/persona.js'], within: 'toolBrief', since: '1.3.0' },
  {
    id: 'HEARD_ANCHOR_SAID_RE',
    pkg: 'fish',
    bridge: { const: 'HEARD_ANCHOR_SAID_RE', frags: ['说过：「'], inBridge: ['说过：「', ' 月 ', ' 日'] },
    files: ['lib/speechanchor.js'],
    within: 'anchorSection',
    since: '1.0.0',
    before: '1.0.7', // 见 HEARD_ANCHOR_LIST_RE 上面那句
    extra: [
      { raw: '`- {T} ${it.date}说过：「${it.text}」`', within: 'anchorSection', what: '主人那几行是「- {T} 日期说过：「原话」」' },
      { raw: '`- 你 ${it.date}说过：「${it.text}」`', within: 'anchorSection', what: '她那几行以「- 你 」开头（桥不动它）' },
      { raw: '`${d.getMonth() + 1} 月 ${d.getDate()} 日`', within: 'dateOf', what: '日期写成「M 月 D 日」' },
    ],
  },
  {
    id: 'HEARD_ANCHOR_END_RE',
    pkg: 'fish',
    bridge: { const: 'HEARD_ANCHOR_END_RE', frags: ['这些是最近几天的，能用就用，用不上别硬套。', '（最近没有能引的东西。想不出就直说，别编一句来引。）'] },
    files: ['lib/speechanchor.js'],
    within: 'anchorSection',
    since: '1.0.0',
    before: '1.0.7', // 见 HEARD_ANCHOR_LIST_RE 上面那句
  },
  {
    id: 'HEARD_ANCHOR_SAID_RE@1.0.7',
    pkg: 'fish',
    bridge: { const: 'HEARD_ANCHOR_SAID_RE', frags: ['说过：「'], inBridge: ['说过：「', ' 月 ', ' 日'] },
    files: ['lib/speechanchor.js'],
    within: 'anchorSection',
    since: '1.0.7',
    extra: [
      { raw: '`- {T} ${it.date}说过：「${it.text}」`', within: 'anchorSection', what: '主人那几行是「- {T} 日期说过：「原话」」' },
      { raw: '`- 你看过', within: 'anchorSection', what: '看过的那几行以「- 你」开头（桥不动它）' },
      { raw: '`${d.getMonth() + 1} 月 ${d.getDate()} 日`', within: 'dateOf', what: '日期写成「M 月 D 日」' },
    ],
  },
  {
    id: 'HEARD_ANCHOR_END_RE@1.0.7',
    pkg: 'fish',
    bridge: { const: 'HEARD_ANCHOR_END_RE', frags: ['这些都能用就用，用不上别硬套。', '（最近没有能引的东西。想不出就直说，别编一句来引。）'] },
    files: ['lib/speechanchor.js'],
    within: 'anchorSection',
    since: '1.0.7',
  },
  // markHeard 的阶段：deriveSelf().stageGate.gateStage（改名不会报错，信封上的阶段就不再压到门上，issue #128 那个「曾到第 N 阶段」）
  { id: 'deriveSelf 的 stageGate', pkg: 'fish', bridge: { text: 'stageGate' }, files: ['lib/derive.js'], where: 'code' },
  { id: 'stageGate 的 gateStage', pkg: 'fish', bridge: { text: 'gateStage' }, files: ['lib/derive.js'], where: 'code' },

  // ---- dsh-onebot-qq ----
  // quoteWithImages 拼「[引用]昵称: 」和 onebot 拼的比（inbound.js expandQuote）；lookAskText 带引用不算「看一眼」
  // 第 48 条 heardBodyOf 拿不到引用原串时按行猜，靠的是 cq.js parseMessage 回复段的占位「[引用]」
  { id: "'[引用]'", pkg: 'onebot', bridge: { literal: '[引用]' }, files: ['lib/inbound.js', 'lib/cq.js'], each: true },
  // quoteWithImages、buildBody、quoteTextOnly：普通图的占位（cq.js parseMessage）
  { id: "'[图片]'", pkg: 'onebot', bridge: { literal: '[图片]' }, files: ['lib/cq.js'] },
  // stickerLabelsPlain、quoteTextOnly：表情包标签「[表情包:文件或链接]」（cq.js parseMessage）
  { id: "'[表情包:'", pkg: 'onebot', bridge: { literal: '[表情包:' }, files: ['lib/cq.js'] },
  // quoteWithImages 用 parseMessage 给的 media[].stickerLabel
  { id: 'parseMessage 的 stickerLabel', pkg: 'onebot', bridge: { text: 'stickerLabel' }, files: ['lib/cq.js'], where: 'code' },
  // 第 42 条 memHeardBody：只取 onebot 信封 <user_message …> 里的字（chat.js wrapUserMessage）
  { id: 'MEM_USER_MESSAGE', pkg: 'onebot', bridge: { const: 'MEM_USER_MESSAGE', frags: ['<user_message', '</user_message>'], inBridge: ['<user_message', '<\\/user_message>'] }, files: ['lib/chat.js'] },
  // 第 48 条 heardBodyOf：信封（同上，另取属性那一段）
  { id: 'HEARD_ENVELOPE_RE', pkg: 'onebot', bridge: { const: 'HEARD_ENVELOPE_RE', frags: ['<user_message', '</user_message>'], inBridge: ['<user_message', '<\\/user_message>'] }, files: ['lib/chat.js'] },
  // 第 48 条 heardBodyOf：信封上每一段的 qq 都得是主人的号才记（wrapUserMessage 写 '<user_message qq="' + userId）
  { id: 'HEARD_QQ_RE', pkg: 'onebot', bridge: { const: 'HEARD_QQ_RE', frags: ['<user_message qq="'], inBridge: ['qq="'] }, files: ['lib/chat.js'] },
  // 第 48 条 heardBodyOf：行首的 @号（cq.js parseMessage 的 at 段拼成 '@全体成员' 或 `@${qq}`）
  { id: 'HEARD_AT_RE', pkg: 'onebot', bridge: { const: 'HEARD_AT_RE', frags: ['@全体成员'], inBridge: ['@', '全体成员'] }, files: ['lib/cq.js'], extra: [{ raw: '`@${qq}`', what: 'at 段拼成「@数字」' }] },
  // 第 48 条 heardBodyOf：行内的媒体、卡片标签整个去掉（cq.js parseMessage 的占位；标签改了字只会让 heard 里留下标签，不会多记别人的话）
  { id: 'HEARD_INLINE_RE', pkg: 'onebot', bridge: { const: 'HEARD_INLINE_RE', frags: ['[图片]', '[语音]', '[视频]', '[位置]', '[戳一戳]', '[卡片:', '[表情包:'], inBridge: ['图片', '语音', '视频', '位置', '戳一戳', '卡片', '表情包', '文件', '分享', '联系人'] }, files: ['lib/cq.js'] },
  // 第 48 条 heardBodyOf：带合并转发的整条不记（展开段「[合并转发 id=…]」在 inbound.js expandForward，占位「[合并转发]」在 cq.js parseMessage）
  { id: "'[合并转发'", pkg: 'onebot', bridge: { literal: '[合并转发' }, files: ['lib/inbound.js', 'lib/cq.js'], each: true },
  // new media.MediaStore(…, { maxBytes, allowPrivateHosts: false })：第 38 条另开一份严的下载器，靠这个选项不下内网地址
  { id: 'MediaStore 的 allowPrivateHosts', pkg: 'onebot', bridge: { text: 'allowPrivateHosts: false' }, files: ['lib/media.js'], where: 'code', frags: ['allowPrivateHosts'] },
  // 认「看一眼」前去掉私聊的「[HH:MM] 」。前缀出自 onebot 的 lib/chat.js：buildDirectMessagePrefix 拼 '[' + formatClock() + '] '，
  // 后面接同一个文件里 wrapUserMessage 的 <user_message …>。认不出时主人私聊说「看一眼」就一直不放行、也不报错，所以前缀那两段在函数里逐个查
  {
    id: 'QQ_DM_CLOCK',
    pkg: 'onebot',
    bridge: { const: 'QQ_DM_CLOCK', frags: ['<user_message '], inBridge: ['<user_message ', '\\] ', '\\['] },
    files: ['lib/chat.js'],
    extra: [
      { str: '[', within: 'buildDirectMessagePrefix', what: '私聊前缀以「[」开头' },
      { str: '] ', within: 'buildDirectMessagePrefix', what: '私聊前缀以「] 」（带空格）结尾' },
      { re: 'return\\s+[A-Za-z0-9_$]+\\s*\\+\\s*\':\'\\s*\\+\\s*[A-Za-z0-9_$]+', within: 'formatClock', what: '钟点是「时:分」' },
    ],
  },

  // ---- dsh-onebot-qq：发 QQ 出错时照 onebot 原文分「确实没发 / 明确被拒 / 不知道到没到」 ----
  // 第 30 条 QQ 空间（qzoneOutcome 等）和第 47 条 im_send（imSendOutcome）。
  // 错误类名是 OneBotNotConnectedError 且文案正好是缺省那句，才算「发之前就被拒、确实没发」
  {
    id: "'OneBotNotConnectedError'",
    pkg: 'onebot',
    bridge: { literal: 'OneBotNotConnectedError' },
    files: ['lib/connection.js'],
    extra: [{ re: "this\\.name\\s*=\\s*'OneBotNotConnectedError'", what: '错误类自己把 name 设成这个' }],
  },
  // 缺省文案；发送前的拒绝是不带参数的 new OneBotNotConnectedError()（connection.js），发出去之后断线带别的文案
  {
    id: "'OneBot WebSocket not connected'",
    pkg: 'onebot',
    bridge: { literal: 'OneBot WebSocket not connected' },
    files: ['lib/connection.js'],
    extra: [{ raw: 'new OneBotNotConnectedError()', what: '发送前的拒绝用缺省文案' }],
  },
  // /^invalid chat target: /：地址不对，确实没发（outbound.js 抛的）。只有第 47 条 im_send 认它，没有它的桥算「桥已不用」
  { id: "'invalid chat target: '", pkg: 'onebot', bridge: { text: 'invalid chat target: ' }, files: ['lib/outbound.js'] },
  // 第 30 条 QQ 空间报错里取 retcode、超时认 timed out；第 47 条 im_send 也认 /\bretcode -?\d+/：
  // QQ 那头回了 retcode 才算「明确没发成」，超时的文案里带 timed out，不算
  {
    id: 'retcode N（OneBot action failed）',
    pkg: 'onebot',
    bridge: { text: 'retcode -?' },
    frags: ['(retcode ', ' timed out after '],
    files: ['lib/connection.js'],
  },

  // ---- dsh-doubao-painter（第 34、41 条） ----
  // 认出插件原文才换 doubao_paint 的说明（lib/index.js）
  { id: 'DOUBAO_PAINT_MARK', pkg: 'painter', bridge: { const: 'DOUBAO_PAINT_MARK' }, files: ['lib/index.js'] },
  // doubao_status 的说明
  { id: 'DOUBAO_STATUS_MARK', pkg: 'painter', bridge: { const: 'DOUBAO_STATUS_MARK' }, files: ['lib/index.js'] },
  // 换 doubao_paint 三个参数的说明（参数名对不上就不换那一个）
  { id: 'doubao_paint 参数名', pkg: 'painter', bridge: { text: 'props.ref_images' }, frags: ['ref_images', 'out_dir', 'prompts'], files: ['lib/index.js'] },
  // doubaoRestartTrue（lib/bridge.mjs「没法上传参考图」那句末尾）
  { id: 'DOUBAO_RESTART_SEEN', pkg: 'painter', bridge: { const: 'DOUBAO_RESTART_SEEN' }, files: ['lib/bridge.mjs'] },
  // 报错里有这句才换成 DOUBAO_NO_PORT_TEXT
  { id: "'没有开调试端口'", pkg: 'painter', bridge: { literal: '没有开调试端口' }, files: ['lib/bridge.mjs'] },
  // 报错里有这句才换成「这得主人那边弄」
  { id: "'找不到豆包主程序'", pkg: 'painter', bridge: { literal: '找不到豆包主程序' }, files: ['lib/bridge.mjs'] },

  // ---- dsh-meme（第 3、24 条） ----
  // 陪伴段整段等于原文才换成 FISH_COMPANION（index.js DEFAULT_COMPANION_PROMPT）：
  // 按常量名整段拼回来比「相等」；另查 gearPrompt 还有原样返回它的那一支（缺省档位、不在 IM 渠道时段落就是它本身）
  {
    id: 'FISH_COMPANION_DEFAULT',
    pkg: 'meme',
    bridge: { const: 'FISH_COMPANION_DEFAULT' },
    files: ['index.js'],
    whole: { name: 'DEFAULT_COMPANION_PROMPT', cmp: 'equals' },
    extra: [{ re: ':\\s*DEFAULT_COMPANION_PROMPT\\s*(?:;|\\n|\\})', within: 'gearPrompt', what: 'gearPrompt 里有原样返回 DEFAULT_COMPANION_PROMPT 的一支' }],
  },
  // 陪伴段的段名
  { id: "'dsh-expression:companion'", pkg: 'meme', bridge: { literal: 'dsh-expression:companion' }, files: ['index.js'] },
  // fishSendMemeResult 认 send_meme 回执的形状（发图档位、发送方式那两种就用插件原文）
  { id: 'send_meme 回执的形状', pkg: 'meme', bridge: { literal: '当前发送方式是' }, frags: ['发图:', '主动发图档位', '当前发送方式是'], files: ['memes.js'] },
  // fishSendMemeText 从插件说明里取「情绪字典: …。」
  { id: "'情绪字典: '", pkg: 'meme', bridge: { text: '情绪字典: ' }, frags: ['情绪字典: '], files: ['memes.js'] },

  // ---- dsh-memewiki（第 37 条） ----
  // 查词结果以「接梗规则」开头（startsWith）才切掉：上游常量多一条规则时 startsWith 照样成立、多的那条会留给她，
  // 所以按常量名（接梗规则）整段拼回来比「相等」；另查结果还是「接梗规则 + '\n' + …」这样拼的
  {
    id: 'MEMEWIKI_RULES',
    pkg: 'memewiki',
    bridge: { const: 'MEMEWIKI_RULES' },
    files: ['lib/index.js'],
    whole: { name: '接梗规则', cmp: 'equals' },
    extra: [{ raw: "接梗规则 + '\\n' +", what: '查词结果是「接梗规则 + 换行 + …」' }],
  },
  // 「没收录」那句后面教她怎么回的半句去掉
  { id: 'MEMEWIKI_MISS_RE', pkg: 'memewiki', bridge: { const: 'MEMEWIKI_MISS_RE', frags: ['词库里没收录「', '别硬解释——说不知道，或者反问一句「这什么梗」。'] }, files: ['lib/index.js'] },
  // 规则对不上时数 status.memewiki.ruleKept
  { id: "'[梗百科'", pkg: 'memewiki', bridge: { literal: '[梗百科' }, files: ['lib/index.js'] },
]

// ② 桥 import 或按路径读的别的插件内部文件
const FILES = [
  // loadSeen（第 20 条「主人来过」）：和 dsh-fish 用同一份模块
  { pkg: 'fish', file: 'lib/wakewin.js', exports: ['enterWake', 'leaveWake'], use: '第 20 条 loadSeen' },
  { pkg: 'fish', file: 'lib/store.js', exports: ['readEvents', 'appendEvent'], use: '第 20 条 loadSeen' },
  { pkg: 'fish', file: 'lib/absence.js', exports: ['lastSeenAt'], use: '第 20 条 loadSeen' },
  { pkg: 'fish', file: 'lib/derive.js', exports: ['deriveSelf'], use: '第 20 条 loadSeen' },
  { pkg: 'fish', file: 'lib/settings.js', exports: ['loadConfig'], use: '第 20 条 loadSeen' },
  // 第 48 条 loadHeard / markHeard：主人在 QQ 上的话记成 heard，挑句用 dsh-fish 自己的 pickHearSentence、频率读 memory.hearEvery（缺省取 HEAR_EVERY），
  // 信封上的 day / stage 照 capture.js（envelopeOf + gateStageOf，没派生过时 deriveSelf 的 stageGate.gateStage），写事件用 store.rootDir 那个 root
  { pkg: 'fish', file: 'lib/hear.js', exports: ['pickHearSentence', 'HEAR_EVERY'], use: '第 48 条 loadHeard' },
  { pkg: 'fish', file: 'lib/derive.js', exports: ['envelopeOf', 'gateStageOf'], use: '第 48 条 markHeard' },
  { pkg: 'fish', file: 'lib/store.js', exports: ['rootDir'], use: '第 48 条 markHeard' },
  // 第 48 条 her_recall 换称呼：认的是 dsh-fish 注册的 her_recall（registerRecall、renderRecall）
  { pkg: 'fish', file: 'lib/recall.js', exports: ['registerRecall', 'renderRecall'], use: '第 48 条 her_recall 的 post-execute' },
  // sanitizeForeign（QQ 空间读到的别人的字）、looksLikeSecret（发说说前查凭据）；加载不到时前者退成只换尖括号、后者拒发
  { pkg: 'fish', file: 'lib/guard.js', exports: ['sanitizeForeign', 'looksLikeSecret'], use: '第 26、30 条 QQ 空间（sanitizeForeign、looksLikeSecret）' },
  // attachQQ（第 8 条起）：ChatBridge
  { pkg: 'onebot', file: 'lib/bridge.js', exports: ['ChatBridge'], use: '第 8 条 attachQQ' },
  // 第 11 条：群白名单、消息归一化
  { pkg: 'onebot', file: 'lib/chat.js', exports: ['groupAllowed'], use: '第 11 条 群白名单' },
  { pkg: 'onebot', file: 'lib/inbound.js', exports: ['normalizeOneBot11'], use: '第 11 条 消息归一化' },
  // 第 38 条：引用里的图
  { pkg: 'onebot', file: 'lib/cq.js', exports: ['parseMessage', 'cqUnescape'], use: '第 38 条 引用里的图' },
  { pkg: 'onebot', file: 'lib/media.js', exports: ['MediaStore'], use: '第 38 条 引用里的图' },
  // 第 16、31、40 条：戳一戳、卡片转文字
  { pkg: 'onebot', file: 'lib/connection.js', exports: ['OneBotConnection'], use: '第 16、31、40 条 onFrame' },
  // memeLocations：dsh-meme 自带图库的位置（按路径读）
  { pkg: 'meme', file: 'memes', dir: true, use: 'memeLocations' },
  { pkg: 'meme', file: 'memes/dafeiyu-001', dir: true, use: 'memeLocations' },
  // 桥按路径读的别的插件的数据文件：静态查上游还写不写这个文件名、还用不用桥读的那几个字段（不读数据文件本身）
  // FISH_HOME_JSON = ~/.dsh-fish/home.json；mainSessionIdFrom 读它的 sessionId 认她的主会话（每轮拼提示都问）
  { pkg: 'fish', file: 'lib/home.js', what: 'home.json', checks: [{ str: 'home.json' }, { code: 'sessionId', what: '字段 sessionId' }], use: 'mainSessionIdFrom' },
  // fishOutingSession 读 ~/.dsh-fish/outings.json 的 outings[].status === 'active' 和 sessionId（她出门时 bring_back 只能从那条会话调）
  {
    pkg: 'fish',
    file: 'lib/outing.js',
    what: 'outings.json',
    checks: [{ str: 'outings.json' }, { code: 'outings:', what: '顶层字段 outings' }, { code: 'status:', what: '字段 status' }, { str: 'active', what: "status 的值 'active'" }, { code: 'sessionId', what: '字段 sessionId' }],
    use: 'fishOutingSession',
  },
  // ONEBOT_CHAT_MAP = <DSH_HOME>/media/onebot/chat-sessions.json（onebot 的 registry.js MAPPING_FILE，放在 index.js defaultMediaDir 下）；
  // groupDigestSection、chatSession 读 [chatId] 的 session（或整条是字符串），places 读键 private:N / group:N
  {
    pkg: 'onebot',
    file: 'lib/registry.js',
    what: 'chat-sessions.json',
    checks: [{ str: 'chat-sessions.json' }, { code: '{session:sessionId}', what: '每条写成 { session: … }' }],
    use: 'groupDigestSection、chatSession、places',
  },
  { pkg: 'onebot', file: 'lib/index.js', what: 'media/onebot 目录', checks: [{ raw: "'media', 'onebot'", within: 'defaultMediaDir', what: "defaultMediaDir 是 <dsh-home>/media/onebot" }], use: 'ONEBOT_CHAT_MAP' },
  { pkg: 'onebot', file: 'lib/chat.js', what: '聊天键 private:N / group:N', checks: [{ str: 'private:' }, { str: 'group:' }], use: 'places' },
]

// ③ 桥替换、包装或在实例上调用的原型方法和字段
const METHODS = [
  // attachQQ 要这几个都在，否则抛错、QQ 整条不接管；前三个被换掉，prefixTurn 被调用，sendToChat 是第 8 条发消息
  { pkg: 'onebot', file: 'lib/bridge.js', cls: 'ChatBridge', methods: ['dispatchFollowup', 'steerMessage', 'onSessionEvent', 'sendToChat', 'prefixTurn'], use: 'attachQQ' },
  // processInbound（第 11、24、28、42、72 条）、buildBody（第 24 条）、expandQuote（第 38 条）、handleInbound（第 72 条）：没有就那一条静悄悄不生效
  { pkg: 'onebot', file: 'lib/bridge.js', cls: 'ChatBridge', methods: ['processInbound', 'buildBody', 'expandQuote', 'handleInbound'], use: '第 11、24、28、38、42、72 条' },
  // 在实例上调：guardedConnectionCall（get_msg、get_image、群历史等十几处）、sendSegments（主会话发图）
  { pkg: 'onebot', file: 'lib/bridge.js', cls: 'ChatBridge', methods: ['guardedConnectionCall', 'sendSegments'], use: '群历史、取消息、取图、主会话发图' },
  // 读实例的 deps.policy（群白名单）、deps.connection.selfId
  { pkg: 'onebot', file: 'lib/bridge.js', cls: 'ChatBridge', fields: ['deps'], code: ['deps.policy', 'deps.connection.selfId'], use: '群白名单、自己的号' },
  // 换 onFrame（戳一戳、卡片转文字）
  { pkg: 'onebot', file: 'lib/connection.js', cls: 'OneBotConnection', methods: ['onFrame'], fields: ['selfId'], use: '第 16、31、40 条' },
  // 必须有 resolve；构造参数 (dir, ttlHours, imageMaxSize, download)
  { pkg: 'onebot', file: 'lib/media.js', cls: 'MediaStore', methods: ['resolve'], use: '第 38 条' },
  // 原型上有这个方法还不够，onebot 自己得还走它：桥换的是 ChatBridge.prototype 上的方法，onebot 要是改成直接调 this.inbound.xxx(…)，
  // 原型方法还在，桥那一条（比如第 38 条引用里的图那道严的下载）就整个被绕过去。onebot 0.10.0 里 bridge.js 的 ctx 包装
  // 把 inbound.js 的 this.ctx.buildBody / expandQuote / dispatchFollowup 绕回原型；processInbound、onSessionEvent、steerMessage 在 bridge.js 里经 this. 调
  {
    pkg: 'onebot',
    file: 'lib/bridge.js',
    cls: 'ChatBridge',
    re: [
      ['ctx 包装 buildBody → this.buildBody', 'buildBody\\s*:\\s*\\([^)]*\\)\\s*=>\\s*this\\.buildBody\\('],
      ['ctx 包装 expandQuote → this.expandQuote', 'expandQuote\\s*:\\s*\\([^)]*\\)\\s*=>\\s*this\\.expandQuote\\('],
      ['ctx 包装 dispatchFollowup → this.dispatchFollowup', 'dispatchFollowup\\s*:\\s*\\([^)]*\\)\\s*=>\\s*this\\.dispatchFollowup\\('],
    ],
    code: ['this.processInbound(', 'this.onSessionEvent(', 'this.steerMessage('],
    use: 'attachQQ 换掉的那几个',
  },
  { pkg: 'onebot', file: 'lib/inbound.js', cls: null, code: ['this.ctx.buildBody(', 'this.ctx.expandQuote(', 'this.ctx.dispatchFollowup('], use: 'attachQQ' },
]

// 可选插件：桥没有它们也照常跑（认它们的那几处只在装了时才用得上）。没给目录、或 profile 里没装时这几个包的行跳过，不算进退出码
const OPTIONAL_PKGS = new Set(['painter', 'meme', 'memewiki'])
const OPTIONAL_GONE = '可选插件不在（不查）'

// 已知的死锚点：桥里还在、上游已经不出的，命中「没找到」时标「已知死锚点」，不算进退出码 1。
// 现在是空的；以后再有，先记在这里、下次改桥时删。
const KNOWN_DEAD = new Set([])

// 桥里名字像锚点、但不归这张表查的顶层常量（桥自己的字，或别处已经在查）
const NOT_CHECKED = {
  FISH_WAKE_NOW_OWN: '桥自己的 context 名（第 66 条：换下 fish:wake-now 用的，没有 provider）',
  MEM_PREFIX: 'nowledge 的工具名前缀（不在这几个包里）',
  WAKE_WORDS_MAX_LINES: '数字，不是字（第 57 条）',
  WAKE_WORDS_DEFAULT: '桥自己的缺省句子（第 57 条，她的叫醒的话.md 没有那段时用）',
  MEM_RECALL_WORDS: 'nowledge 的回忆词表：case-patch-gate-mem-recall 的 c0、case-retry-steer-refusals 的 c2 拿装着的 nowledge 核',
  MEM_BRIDGE_HEAD: '桥自己的抬头',
  AFTER_REACT_PER_LINE: '数字，不是字',
  LIFE_TAIL_LINES: '数字，不是字',
  QZONE_PENDING_HEAD: '桥自己的字',
  HELPER_REPLY_HEAD: '桥自己的字',
  HELPER_SECTION: '桥自己的段',
  REPLIER_RULES: '桥自己的字（回复器）',
  STS_SECTION: '桥自己的段',
  FISH_PATCH_HEAD: 'apply_patch 的格式（宿主的，不在这几个包里）',
  FISH_VISUAL_LINE: '桥自己写给她的句子',
  DOUBAO_HINT_WORDS: '豆包页面上的字，不是插件的',
  FISH_CARD_MARK: '桥自己转到 QQ 的卡的抬头（3800）',
  TEACH_PICK_WORDS: '桥自己写进表达对照.md 的字（第 35 条）',
  WATCH_LOOK_TAIL: '桥自己加在 screen_look 回执后面的字（第 36 条）',
  GATE_TEXT_ID: '第 52 条嵌进去的 audience.mjs：门那句话的编号（门自己的字，core T1 核）',
  POLICY_DEFAULT: '第 52 条嵌进去的 audience.mjs：每种受众的默认档（门自己的表）',
  ENVELOPE_TAIL: '第 52 条嵌进去的 audience.mjs：信封行尾的认法（和 P0 核心 envelopeOf 同一套，core T1、test-p1 核）',
  TEACH_PREFIX: '第 52 条嵌进去的 audience.mjs：教学模式行的开头（桥第 35 条自己的字，core T1-c 核）',
  ODD_PREFIX: '第 52 条嵌进去的 audience.mjs：\\\\ 一类路径写法（门自己的认法）',
  MEME_LINE: '第 52 条嵌进去的 audience.mjs：send_meme 回执里「N. 描述 | absPath: <路径>」那一行（桥 fishSendMemeResult 的格式，门自己的认法，core T1 核）',
  ONEBOT_SID: '第 52 条嵌进去的 audience.mjs（1.3.0）：onebot 会话 id 的认法（带不带 36 进制后缀；门自己的认法，core T1、test-p1 核）',
  INBOX_FILE_MAX_LINES: '数字，不是字（第 62 条，群信箱文件最大行数）',
  INBOX_MAX_WORDS: '数字，不是字（第 62 条，每群最多词数）',
  OFFER_FTS_NOISE_WORDS: '桥给全文检索去掉的常见问词，不依赖上游文案',
  LB_LABEL_DEFAULT: '桥自己的缺省叫法（身份配置没给主人的叫法时用），不是上游的字',
  LB_ID: '桥读进来的身份配置（对象），不是字',
  LB_OWNER_KNOWN: '布尔（身份配置读没读成），不是字',
  VRC_CHAT_LINES: '数字，不是字（第 33 条，头顶聊天框一条最多几行）',
  VRC_BRIEF_TAIL: '桥自己写的 vrc 工具说明（第 33 条）',
  VRC_LINE: 'VRChat 自己日志的行格式（第 33 条），不在这几个包里；case-vrc 拿真格式的假日志核',
  VRC_SELF: 'VRChat 自己日志里登录那一行（第 33 条），不在这几个包里；case-vrc 拿真格式的假日志核',
  VRC_SERVER_MARK: '桥自己的记号文件路径（第 33 条：动作服务器是桥开的才由桥关）',
}
const ANCHOR_NAME_RE = /^[ \t]*const ([A-Z][A-Z0-9_]*(?:SEEN|MARK|DEFAULT|TAIL|HEAD|LEAD|FOLD|BRIEF|LINE|LINES|SELF|WATCH|RULES|MISS_RE|UNDER|OWN|BILI|ID|PREFIX|EXACT|SECTION|CLOCK|WORDS))\s*=/gm

// ---------------------------------------------------------------- JS 词法扫描（只认字符串、模板、注释、正则字面量）
/**
 * 返回 strings：每个字符串字面量 / 模板片段解码后的字和行号；
 * bare：和源码等长，注释、字符串内容、正则内容都换成空格（换行留着），给查名字、配括号用。
 */
function scanJs (src) {
  const strings = []
  const out = src.split('')
  const nc = src.split('') // 只空掉注释（字符串留着），给 raw / re 检查用
  const blank = (from, to) => { for (let k = from; k < to; k++) if (out[k] !== '\n') out[k] = ' ' }
  const blankComment = (from, to) => { blank(from, to); for (let k = from; k < to; k++) if (nc[k] !== '\n') nc[k] = ' ' }
  let i = 0
  let line = 1
  const n = src.length
  let lastSig = ''
  const tpl = []
  const KW = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'yield', 'await', 'instanceof'])
  const readTemplateChunk = () => {
    const startLine = line
    const from = i
    let raw = ''
    while (i < n) {
      const c = src[i]
      if (c === '\\') { raw += c + (src[i + 1] ?? ''); if (src[i + 1] === '\n') line++; i += 2; continue }
      if (c === '`') { blank(from, i); i++; strings.push({ text: decodeJsString(raw), line: startLine, pos: from }); return 'end' }
      if (c === '$' && src[i + 1] === '{') { blank(from, i); i += 2; strings.push({ text: decodeJsString(raw), line: startLine, pos: from }); return 'expr' }
      if (c === '\n') line++
      raw += c
      i++
    }
    blank(from, i)
    strings.push({ text: decodeJsString(raw), line: startLine, pos: from })
    return 'end'
  }
  while (i < n) {
    const c = src[i]
    const d = src[i + 1]
    if (c === '\n') { line++; i++; continue }
    if (c === ' ' || c === '\t' || c === '\r' || c === '﻿') { i++; continue }
    if (c === '/' && d === '/') { const from = i; while (i < n && src[i] !== '\n') i++; blankComment(from, i); continue }
    if (c === '/' && d === '*') {
      const from = i
      i += 2
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { if (src[i] === '\n') line++; i++ }
      i += 2
      blankComment(from, Math.min(i, n))
      continue
    }
    if (c === '\'' || c === '"') {
      const startLine = line
      let raw = ''
      i++
      const from = i
      while (i < n && src[i] !== c) {
        if (src[i] === '\\') { raw += src[i] + (src[i + 1] ?? ''); if (src[i + 1] === '\n') line++; i += 2; continue }
        if (src[i] === '\n') break
        raw += src[i]
        i++
      }
      blank(from, i)
      i++
      strings.push({ text: decodeJsString(raw), line: startLine, pos: from })
      lastSig = 'str'
      continue
    }
    if (c === '`') {
      i++
      if (readTemplateChunk() === 'expr') tpl.push(0)
      lastSig = 'str'
      continue
    }
    if (c === '{') { if (tpl.length > 0) tpl[tpl.length - 1]++; i++; lastSig = '{'; continue }
    if (c === '}') {
      if (tpl.length > 0 && tpl[tpl.length - 1] === 0) {
        tpl.pop()
        i++
        if (readTemplateChunk() === 'expr') tpl.push(0)
        lastSig = 'str'
        continue
      }
      if (tpl.length > 0) tpl[tpl.length - 1]--
      i++
      lastSig = '}'
      continue
    }
    if (c === '/') {
      const regexOk = lastSig === '' || /^[(,=:[!&|?{};+\-*%<>~^]$/.test(lastSig) || KW.has(lastSig)
      if (regexOk) {
        i++
        const from = i
        let cls = false
        while (i < n) {
          const r = src[i]
          if (r === '\\') { i += 2; continue }
          if (r === '\n') break
          if (r === '[') cls = true
          else if (r === ']') cls = false
          else if (r === '/' && !cls) break
          i++
        }
        blank(from, i)
        i++
        while (i < n && /[a-z]/i.test(src[i])) i++
        lastSig = 'regex'
        continue
      }
    }
    if (/[A-Za-z0-9_$]/.test(c) || c.charCodeAt(0) > 127) {
      let w = ''
      while (i < n && (/[A-Za-z0-9_$]/.test(src[i]) || (src.charCodeAt(i) > 127 && !/\s/.test(src[i])))) w += src[i++]
      lastSig = KW.has(w) ? w : 'id'
      continue
    }
    i++
    lastSig = (c === ')' || c === ']') ? 'id' : c
  }
  return { strings, bare: out.join(''), nocomment: nc.join('') }
}
function decodeJsString (raw) {
  return raw.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|\r\n|[\s\S])/g, (m, e) => {
    if (e[0] === 'u' && e[1] === '{') return String.fromCodePoint(parseInt(e.slice(2, -1), 16))
    if (e[0] === 'u' && e.length === 5) return String.fromCharCode(parseInt(e.slice(1), 16))
    if (e[0] === 'x' && e.length === 3) return String.fromCharCode(parseInt(e.slice(1), 16))
    switch (e) {
      case 'n': return '\n'
      case 't': return '\t'
      case 'r': return '\r'
      case 'b': return '\b'
      case 'f': return '\f'
      case 'v': return '\v'
      case '0': return '\0'
      case '\n': case '\r\n': case '\r': return ''
      default: return e
    }
  })
}
/** lbDynRe 里 ${…} 换成的记号：「⟨名字⟩」。只是占位，不含括号和 |，不会被当成字面片段或选择组里的一支 */
const DYN_SLOT = (name) => `⟨${name}⟩`
/**
 * 从 pos 起读一个值：字符串（可以用 + 拼几段）、不带 ${} 的模板、正则字面量，
 * 或者带叫法的正则 lbDynRe(() => String.raw`…`, flags)（桥按眼下认过的叫法现拼的那种）：读成正则的源码，
 * 里面的 ${名字()} 换成 DYN_SLOT(名字)，回 { kind: 'regex', source, dyn: true }。读不懂返回 null
 */
function readValueAt (src, pos) {
  let i = pos
  const ws = () => { while (i < src.length && /\s/.test(src[i])) i++ }
  ws()
  if (src.startsWith('lbDynRe(', i)) {
    i += 'lbDynRe('.length
    ws()
    if (!src.startsWith('()', i)) return null
    i += 2
    ws()
    if (!src.startsWith('=>', i)) return null
    i += 2
    ws()
    const rawTag = src.startsWith('String.raw', i)
    if (rawTag) { i += 'String.raw'.length; ws() }
    if (src[i] !== '`') return null
    i++
    let raw = ''
    while (i < src.length && src[i] !== '`') {
      if (src[i] === '\\') { raw += src[i] + src[i + 1]; i += 2; continue }
      if (src[i] === '$' && src[i + 1] === '{') {
        // 只认一个名字的调用或引用（${OWNER_ALT()} 这样）；里面再有括号以外的东西就不猜
        const end = src.indexOf('}', i + 2)
        const expr = end < 0 ? '' : src.slice(i + 2, end).trim()
        const m = /^([A-Za-z_$][\w$]*)(?:\(\))?$/.exec(expr)
        if (m === null) return null
        raw += DYN_SLOT(m[1])
        i = end + 1
        continue
      }
      raw += src[i]
      i++
    }
    if (src[i] !== '`') return null
    return { kind: 'regex', source: rawTag ? raw : decodeJsString(raw), dyn: true }
  }
  if (src[i] === '/') {
    const from = i + 1
    let cls = false
    i++
    while (i < src.length) {
      const r = src[i]
      if (r === '\\') { i += 2; continue }
      if (r === '\n') return null
      if (r === '[') cls = true
      else if (r === ']') cls = false
      else if (r === '/' && !cls) break
      i++
    }
    return { kind: 'regex', source: src.slice(from, i) }
  }
  let text = ''
  let any = false
  for (;;) {
    ws()
    const q = src[i]
    if (q !== '\'' && q !== '"' && q !== '`') break
    i++
    let raw = ''
    while (i < src.length && src[i] !== q) {
      if (src[i] === '\\') { raw += src[i] + src[i + 1]; i += 2; continue }
      if (q === '`' && src[i] === '$' && src[i + 1] === '{') return null
      if (q !== '`' && src[i] === '\n') return null
      raw += src[i]
      i++
    }
    i++
    text += decodeJsString(raw)
    any = true
    ws()
    if (src[i] === '+') { i++; continue }
    break
  }
  return any ? { kind: 'string', text } : null
}
/** 从 open（一个左括号的位置）起找配对的右括号；bare 里字符串、注释、正则都已经空掉了 */
function matchBracket (bare, open) {
  const pairs = { '{': '}', '[': ']', '(': ')' }
  const stack = [pairs[bare[open]]]
  for (let k = open + 1; k < bare.length; k++) {
    const c = bare[k]
    if (pairs[c]) stack.push(pairs[c])
    else if (c === '}' || c === ']' || c === ')') {
      if (stack.pop() !== c) return -1
      if (stack.length === 0) return k
    }
  }
  return -1
}
/**
 * 正则源码里每一个括号组按它这一层的 | 分出来的那几支（组的开头 ?: ?= ?! ?<= ?<! ?<名字> 不算进支里；
 * 转义的字符、字符类 [...] 里的括号和 | 不算）。里层的组整段算外层的一支，自己另算一组
 */
function regexGroupAlts (source) {
  const out = []
  const stack = []
  let cls = false
  const addTo = (s) => { if (stack.length > 0) stack[stack.length - 1].cur += s }
  for (let k = 0; k < source.length; k++) {
    const c = source[k]
    if (c === '\\') { addTo(source.slice(k, k + 2)); k++; continue }
    if (cls) { if (c === ']') cls = false; addTo(c); continue }
    if (c === '[') { cls = true; addTo(c); continue }
    if (c === '(') {
      const head = /^\?(?::|=|!|<=|<!|<[A-Za-z_$][\w$]*>)/.exec(source.slice(k + 1))?.[0] ?? ''
      stack.push({ head, alts: [], cur: '' })
      k += head.length
      continue
    }
    if (c === ')' && stack.length > 0) {
      const g = stack.pop()
      g.alts.push(g.cur)
      out.push(g.alts)
      addTo(`(${g.head}${g.alts.join('|')})`)
      continue
    }
    if (c === '|' && stack.length > 0) { const g = stack[stack.length - 1]; g.alts.push(g.cur); g.cur = ''; continue }
    addTo(c)
  }
  return out
}
const lineOf = (src, pos) => src.slice(0, pos).split('\n').length
const countIn = (hay, needle) => (needle === '' ? 0 : hay.split(needle).length - 1)
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** 上游拼回来的整段 up 和桥的 br 差在哪儿（只报位置和前后十来个字） */
const firstDiff = (up, br, mode = 'equals') => {
  const cut = (s, i) => s.slice(i, i + 12).replace(/\n/g, '⏎') + (s.length > i + 12 ? '…' : '')
  if (mode !== 'equals') {
    let k = 0
    while (k < br.length && up.includes(br.slice(0, k + 1))) k++
    return `上游整段里找得到桥这段的前 ${k} 个字，从「${cut(br, k)}」起找不到`
  }
  let i = 0
  while (i < up.length && i < br.length && up[i] === br[i]) i++
  if (i === br.length) return `上游多出「${cut(up, i)}」（第 ${i + 1} 个字起）`
  if (i === up.length) return `上游少了「${cut(br, i)}」（第 ${i + 1} 个字起）`
  return `第 ${i + 1} 个字起不同：上游「${cut(up, i)}」、桥「${cut(br, i)}」`
}

/**
 * 从 pos 起读一个只由字符串拼成的表达式（'a' + 'b' + `c`，模板里不能有 ${}），读到哪儿算完由调用方核：
 * 返回 { text, end }，end 是最后一段字符串后面的位置；中间夹了别的东西（变量、函数调用）返回 null。
 */
function readStringExpr (src, pos) {
  let i = pos
  const ws = () => { while (i < src.length && /\s/.test(src[i])) i++ }
  let text = ''
  for (;;) {
    ws()
    const q = src[i]
    if (q !== '\'' && q !== '"' && q !== '`') return null
    i++
    let raw = ''
    while (i < src.length && src[i] !== q) {
      if (src[i] === '\\') { raw += src[i] + src[i + 1]; i += 2; continue }
      if (q === '`' && src[i] === '$' && src[i + 1] === '{') return null
      if (q !== '`' && src[i] === '\n') return null
      raw += src[i]
      i++
    }
    if (i >= src.length) return null
    i++
    text += decodeJsString(raw)
    const save = i
    ws()
    if (src[i] === '+') { i++; continue }
    return { text, end: save }
  }
}
/** end 之后是不是一个表达式的结尾（; , ) ] } 换行后不接运算符 / 文件尾） */
function exprEndsAt (src, end) {
  let i = end
  while (i < src.length && (src[i] === ' ' || src[i] === '\t' || src[i] === '\r')) i++
  if (i >= src.length || ';,)]}'.includes(src[i])) return true
  if (src[i] === '/' && src[i + 1] === '/') return true
  if (src[i] !== '\n') return false
  while (i < src.length && /\s/.test(src[i])) i++
  if (src.startsWith('//', i) || src.startsWith('/*', i)) return true
  return i >= src.length || !'+-*/%.?:|&[(`'.includes(src[i])
}
/**
 * 在上游一个文件里按常量名把整段拼回来：const / let / var / export const，
 * 值是 '…' + '…' 拼的字符串，或 ['…', '…'].join('…')（join 不给参数按 ','）。
 * 返回 { text, line } ；没有这个名字返回 { missing: true }；有不止一处定义返回 { ambiguous: n }；拼不回来返回 { unreadable: true, line }
 */
function upstreamConstValue (f, name) {
  const re = new RegExp(`(?:^|[\\s;{}])(?:export\\s+)?(?:const|let|var)\\s+${esc(name)}\\s*=(?!=)`, 'gm')
  const hits = [...f.bare.matchAll(re)]
  if (hits.length === 0) return { missing: true }
  if (hits.length > 1) return { ambiguous: hits.length }
  const at = hits[0].index + hits[0][0].length
  const line = lineOf(f.src, hits[0].index + hits[0][0].search(/\S/))
  let i = at
  while (i < f.src.length && /\s/.test(f.src[i])) i++
  if (f.src[i] === '[') {
    const close = matchBracket(f.bare, i)
    if (close < 0) return { unreadable: true, line }
    const parts = []
    let k = i + 1
    for (;;) {
      while (k < close && /\s/.test(f.src[k])) k++
      if (k >= close) break
      const v = readStringExpr(f.src, k)
      if (v === null) return { unreadable: true, line }
      parts.push(v.text)
      k = v.end
      while (k < close && /\s/.test(f.src[k])) k++
      if (f.src[k] === ',') { k++; continue }
      if (k >= close) break
      return { unreadable: true, line }
    }
    k = close + 1
    const jm = /^\s*\.\s*join\s*\(\s*/.exec(f.src.slice(k))
    if (jm === null) return { unreadable: true, line }
    k += jm[0].length
    let sep = ','
    if (f.src[k] !== ')') {
      const s = readStringExpr(f.src, k)
      if (s === null) return { unreadable: true, line }
      sep = s.text
      k = s.end
      while (k < f.src.length && /\s/.test(f.src[k])) k++
    }
    if (f.src[k] !== ')') return { unreadable: true, line }
    if (!exprEndsAt(f.src, k + 1)) return { unreadable: true, line }
    return { text: parts.join(sep), line }
  }
  const v = readStringExpr(f.src, i)
  if (v === null || !exprEndsAt(f.src, v.end)) return { unreadable: true, line }
  return { text: v.text, line }
}
/** 函数体的范围 [开括号, 闭括号]：function NAME(…) {、方法 NAME(…) {、const NAME = (…) => {；找不到返回 null */
function fnRange (f, name) {
  const re = new RegExp(`(?<![A-Za-z0-9_$.])${esc(name)}\\s*(?:=\\s*(?:async\\s+)?(?:function\\s*\\*?\\s*)?)?\\(`, 'g')
  for (const m of f.bare.matchAll(re)) {
    const open = m.index + m[0].length - 1
    const close = matchBracket(f.bare, open)
    if (close < 0) continue
    let k = close + 1
    while (k < f.bare.length && /\s/.test(f.bare[k])) k++
    if (f.bare.startsWith('=>', k)) { k += 2; while (k < f.bare.length && /\s/.test(f.bare[k])) k++ }
    if (f.bare[k] !== '{') continue
    const end = matchBracket(f.bare, k)
    if (end < 0) continue
    return [k, end]
  }
  return null
}

// ---------------------------------------------------------------- 参数
function main (argv = process.argv.slice(2)) {
  const USAGE = '用法：node anchor-check.mjs <桥文件> --profile <DSH 的 profile 目录> [--json <输出文件>]\n' +
    '      node anchor-check.mjs <桥文件> [--fish <目录>] [--onebot <目录>] [--painter <目录>] [--meme <目录>] [--memewiki <目录>] [--json <输出文件>]\n' +
    '      node anchor-check.mjs --find <一段字> [--profile <目录> | 包目录参数]'
  const opts = {}
  const positional = []
  for (let k = 0; k < argv.length; k++) {
    const a = argv[k]
    if (/^--(profile|fish|onebot|painter|meme|memewiki|json|find)$/.test(a)) {
      if (k + 1 >= argv.length) { console.error(`${a} 后面要跟一个值\n${USAGE}`); process.exit(2) }
      opts[a.slice(2)] = argv[++k]
    } else if (a === '-h' || a === '--help') { console.log(USAGE); process.exit(0) } else if (a.startsWith('--')) { console.error(`不认识的参数 ${a}\n${USAGE}`); process.exit(2) } else positional.push(a)
  }
  // 包目录：--profile 给的 profile（或它的 node_modules）里拼；单独给的 --fish 等盖过它。都没给 = 包不在，不猜缺省位置
  let NM = null
  if (opts.profile !== undefined) {
    const p = resolve(opts.profile)
    NM = basename(p).toLowerCase() === 'node_modules' ? p : join(p, 'node_modules')
    if (!existsSync(NM)) { console.error(`--profile 给的目录里没有 node_modules：${p}`); process.exit(2) }
  }
  const NOT_GIVEN = '（没给 --profile，也没单独给这个包的目录）'
  // dsh-fish 照桥的找法：有 @ssamurias/dsh-fish 用它，否则 dsh-fish（桥改了找法，这里跟着改）
  const fishIn = (nm) => { const plain = join(nm, 'dsh-fish'); const scoped = join(nm, '@ssamurias', 'dsh-fish'); return existsSync(scoped) ? scoped : plain }
  const DEFAULTS = {
    fish: NM === null ? NOT_GIVEN : fishIn(NM),
    onebot: NM === null ? NOT_GIVEN : join(NM, 'dsh-onebot-qq'),
    painter: NM === null ? NOT_GIVEN : join(NM, 'dsh-doubao-painter'),
    meme: NM === null ? NOT_GIVEN : join(NM, 'dsh-meme'),
    memewiki: NM === null ? NOT_GIVEN : join(NM, 'dsh-memewiki'),
  }
  const PKG_LABEL = { fish: 'dsh-fish', onebot: 'dsh-onebot-qq', painter: 'dsh-doubao-painter', meme: 'dsh-meme', memewiki: 'dsh-memewiki' }
  const pkgDirs = Object.fromEntries(Object.keys(DEFAULTS).map((k) => [k, opts[k] !== undefined ? resolve(opts[k]) : DEFAULTS[k] === NOT_GIVEN ? NOT_GIVEN : resolve(DEFAULTS[k])]))
  for (const k of Object.keys(DEFAULTS)) {
    if (opts[k] !== undefined && !existsSync(join(pkgDirs[k], 'package.json'))) { console.error(`--${k} 给的目录里没有 package.json：${pkgDirs[k]}（解开的 npm 包要指到 package/ 那一层）`); process.exit(2) }
  }
  // --json：不许写到 profile 目录、~/.dsh、~/.dsh-fish 下面（连经过 junction / 链接绕进去的），已经在的文件不覆盖
  let jsonOut = null
  if (opts.json !== undefined) {
    const home = homedir()
    jsonOut = resolve(opts.json)
    const inside = (p, root) => { const x = p.toLowerCase(); const r = resolve(root).toLowerCase(); return x === r || x.startsWith(r + sep) }
    // 最近一层存在的上级目录取 realpath，再接上后面那几段
    let probe = jsonOut
    const rest = []
    while (!existsSync(probe) && dirname(probe) !== probe) { rest.unshift(basename(probe)); probe = dirname(probe) }
    let real = jsonOut
    try { real = join(realpathSync.native(probe), ...rest) } catch { /* 取不到就按字面比 */ }
    const roots = [join(home, '.dsh'), join(home, '.dsh-fish'), ...(NM === null ? [] : [dirname(NM)])]
    const realRoots = roots.map((r) => { try { return realpathSync.native(r) } catch { return r } })
    if ([jsonOut, real].some((p) => roots.some((r) => inside(p, r)) || realRoots.some((r) => inside(p, r)))) { console.error(`--json 不能写在 profile 目录、~/.dsh 或 ~/.dsh-fish 下面：${jsonOut}`); process.exit(2) }
    if (existsSync(jsonOut)) { console.error(`--json 的文件已经在了，不覆盖：${jsonOut}`); process.exit(2) }
  }
  const notes = []
  if (opts.fish === undefined && NM !== null && existsSync(join(NM, '@ssamurias', 'dsh-fish')) && existsSync(join(NM, 'dsh-fish'))) notes.push('dsh-fish 装了两份（dsh-fish 和 @ssamurias/dsh-fish）；照桥的找法查的是 @ssamurias 那份')

  // dsh-fish 包里字符串字面量的 {T}（1.0 起模板里指主人的占位，出口按代称填）当「他」数；原样的另存在 raw 里，看是不是只靠这样才数到
  const OWNER_SLOT = '{T}'
  const isFishFile = (abs) => { const r = resolve(pkgDirs.fish).toLowerCase(); const x = resolve(abs).toLowerCase(); return x === r || x.startsWith(r + sep) }
  const fillSlot = (pkg, s) => (pkg === 'fish' ? String(s).replaceAll(OWNER_SLOT, '他') : String(s))

  // ---------------------------------------------------------------- 包扫描（缓存）
  const fileCache = new Map()
  const scanFile = (abs) => {
    if (!fileCache.has(abs)) {
      let src = readFileSync(abs, 'utf8').replace(/\r\n/g, '\n')
      if (src.charCodeAt(0) === 0xfeff) src = src.slice(1)
      const scanned = scanJs(src)
      if (isFishFile(abs)) scanned.strings = scanned.strings.map((x) => ({ ...x, raw: x.text, text: fillSlot('fish', x.text) }))
      fileCache.set(abs, { src, ...scanned })
    }
    return fileCache.get(abs)
  }
  const pkgFilesCache = new Map()
  const pkgFiles = (pkg) => {
    if (!pkgFilesCache.has(pkg)) {
      const root = pkgDirs[pkg]
      const list = []
      const walk = (d) => {
        for (const e of readdirSync(d)) {
          if (e === 'node_modules' || e === '.git') continue
          const p = join(d, e)
          const st = statSync(p)
          if (st.isDirectory()) walk(p)
          else if (/\.(?:m|c)?js$/.test(e)) list.push(relative(root, p).replaceAll('\\', '/'))
        }
      }
      walk(root)
      pkgFilesCache.set(pkg, list)
    }
    return pkgFilesCache.get(pkg)
  }
  const pkgVersion = (pkg) => {
    try { return JSON.parse(readFileSync(join(pkgDirs[pkg], 'package.json'), 'utf8')).version ?? '?' } catch { return null }
  }
  /**
   * 一段字在某个文件里出现几次：where 'str' 数字符串字面量里的，'code' 数去掉注释和字符串的代码。
   * within 给了函数名就只数那个函数体里的；文件不在返回 null，函数找不到返回 -1
   */
  const countInFile = (pkg, rel, needle, where, within, raw = false) => {
    const abs = join(pkgDirs[pkg], rel)
    if (!existsSync(abs)) return null
    const f = scanFile(abs)
    let from = 0
    let to = f.src.length
    if (within !== undefined) {
      const r = fnRange(f, within)
      if (r === null) return -1
      ;[from, to] = r
    }
    if (where === 'code') return countIn(f.bare.slice(from, to + 1), needle)
    return f.strings.filter((s) => s.pos >= from && s.pos <= to).reduce((a, s) => a + countIn(raw ? s.raw ?? s.text : s.text, needle), 0)
  }
  /**
   * 一条附加检查 { str | code | raw | re, within? }：str 数字符串字面量里的；code 数代码（去掉注释和字符串、不看空白）；
   * raw 数去掉注释的源码（字符串留着，查模板、调用的写法）；re 是正则，也对去掉注释的源码。文件不在返回 null，within 的函数找不到返回 -1
   */
  const evalCheck = (pkg, rel, chk) => {
    const abs = join(pkgDirs[pkg], rel)
    if (!existsSync(abs)) return null
    const f = scanFile(abs)
    let from = 0
    let to = f.src.length
    if (chk.within !== undefined) {
      const r = fnRange(f, chk.within)
      if (r === null) return -1
      ;[from, to] = r
    }
    if (chk.str !== undefined) return f.strings.filter((s) => s.pos >= from && s.pos <= to).reduce((a, s) => a + countIn(s.text, chk.str), 0)
    if (chk.code !== undefined) return countIn(f.bare.slice(from, to + 1).replace(/\s+/g, ''), chk.code.replace(/\s+/g, ''))
    if (chk.raw !== undefined) return countIn(f.nocomment.slice(from, to + 1), chk.raw)
    if (chk.re !== undefined) return [...f.nocomment.slice(from, to + 1).matchAll(new RegExp(chk.re, 'g'))].length
    return 0
  }
  const checkLabel = (chk) => chk.what ?? `${chk.str !== undefined ? '字符串' : chk.code !== undefined ? '代码' : chk.raw !== undefined ? '源码' : '正则'}「${chk.str ?? chk.code ?? chk.raw ?? chk.re}」${chk.within !== undefined ? `（${chk.within} 里）` : ''}`
  const checkResult = (n, chk) => (n === null ? '文件不在' : n === -1 ? `没有函数 ${chk.within}` : String(n))

  // ---------------------------------------------------------------- --find
  if (opts.find !== undefined) {
    const needle = opts.find
    for (const pkg of Object.keys(pkgDirs)) {
      if (!existsSync(pkgDirs[pkg])) { console.log(`== ${PKG_LABEL[pkg]}：目录不在 ${pkgDirs[pkg]}`); continue }
      console.log(`== ${PKG_LABEL[pkg]} ${pkgVersion(pkg) ?? ''}（${pkgDirs[pkg]}）`)
      for (const rel of pkgFiles(pkg)) {
        const f = scanFile(join(pkgDirs[pkg], rel))
        const hits = f.strings.filter((s) => s.text.includes(needle)).map((s) => s.line)
        const code = countIn(f.bare, needle)
        const raw = countIn(f.src, needle)
        if (hits.length || code || raw) console.log(`  ${rel}：字符串里 ${hits.length} 处（行 ${hits.join('、') || '-'}），代码里 ${code}，连注释 ${raw}`)
      }
    }
    process.exit(0)
  }

  // ---------------------------------------------------------------- 桥
  if (positional.length !== 1) { console.error(USAGE); process.exit(2) }
  const bridgePath = resolve(positional[0])
  let bridgeSrc
  try { bridgeSrc = readFileSync(bridgePath, 'utf8').replace(/\r\n/g, '\n') } catch (err) { console.error(`桥文件读不了：${bridgePath}（${err.message}）`); process.exit(2) }
  const bridgeSha = createHash('sha256').update(readFileSync(bridgePath)).digest('hex')
  const bridgeScan = scanJs(bridgeSrc)
  const bridgeStrings = new Set(bridgeScan.strings.map((s) => s.text))
  /** 桥里常量 name：{ pos, line, value, uses: [行号] }；没有定义返回 null */
  const bridgeConst = (name) => {
    const m = new RegExp(`^[ \\t]*const ${esc(name)}\\s*=`, 'm').exec(bridgeScan.bare)
    if (!m) return null
    const pos = m.index + m[0].length
    const defLine = lineOf(bridgeSrc, m.index + m[0].indexOf('const'))
    const uses = []
    const re = new RegExp(`(?<![A-Za-z0-9_$])${esc(name)}(?![A-Za-z0-9_$])`, 'g')
    let u
    while ((u = re.exec(bridgeScan.bare)) !== null) {
      const l = lineOf(bridgeSrc, u.index)
      if (l !== defLine && !uses.includes(l)) uses.push(l)
    }
    return { pos, line: defLine, uses }
  }
  /** 桥里数组常量 name 的各条第一个元素：[{ value, line }] */
  const bridgeArrayFirsts = (name) => {
    const c = bridgeConst(name)
    if (c === null) return null
    let open = c.pos
    while (open < bridgeScan.bare.length && /\s/.test(bridgeScan.bare[open])) open++
    if (bridgeScan.bare[open] !== '[') return null
    const close = matchBracket(bridgeScan.bare, open)
    if (close < 0) return null
    const out = []
    let depth = 0
    for (let k = open + 1; k < close; k++) {
      const ch = bridgeScan.bare[k]
      if (ch === '[' && depth === 0) out.push({ value: readValueAt(bridgeSrc, k + 1), line: lineOf(bridgeSrc, k) })
      if (ch === '[' || ch === '{' || ch === '(') depth++
      else if (ch === ']' || ch === '}' || ch === ')') depth--
    }
    return { ...c, entries: out }
  }
  const linesOfLiteral = (pred) => [...new Set(bridgeScan.strings.filter((s) => pred(s.text)).map((s) => s.line))]

  // 版本号前三段（-local.N 这类后缀不看）
  const verOf = (v) => { const m = /^(\d+)\.(\d+)\.(\d+)/.exec(String(v ?? '')); return m === null ? null : [Number(m[1]), Number(m[2]), Number(m[3])] }
  const verLess = (a, b) => { for (let k = 0; k < 3; k++) if (a[k] !== b[k]) return a[k] < b[k]; return false }
  /** since / before 不在范围里时返回一句说明，在范围里（或版本号读不出来）返回 '' */
  const versionGate = (a) => {
    const v = verOf(pkgVersion(a.pkg))
    if (v === null) return ''
    if (a.since !== undefined && verLess(v, verOf(a.since))) return `${pkgVersion(a.pkg)} 早于 ${a.since}，这一版还没有`
    if (a.before !== undefined && !verLess(v, verOf(a.before))) return `${pkgVersion(a.pkg)} 不早于 ${a.before}，上游已经没有这一处；桥留着给旧版用`
    return ''
  }
  /** 上游这里是 {T} 时，桥那一侧认不认得出别的代称：认得出返回 ''，认不出返回理由 */
  const pronounGap = (name) => {
    const c = bridgeConst(name)
    if (c === null) return ''
    const v = readValueAt(bridgeSrc, c.pos)
    if (v?.kind === 'regex') {
      // 要有一个选择组同时列着 他、她、TA（「其他」「TA」出现在别处不算）。组里可以再套组（(?:他|她|TA|(?:⟨OWNER_ALT⟩)) 这样），按这一层的 | 分支
      const groups = regexGroupAlts(v.source)
      const best = groups.reduce((acc, g) => { const miss = ['他', '她', 'TA'].filter((p) => !g.includes(p)); return miss.length < acc.length ? miss : acc }, ['他', '她', 'TA'])
      return best.length > 0 ? `上游这里是 {T}（按代称填），桥的正则没有一个同时认 他 / 她 / TA 的选择组（缺：${best.join('、')}）` : ''
    }
    const bareLines = bridgeScan.bare.split('\n')
    const bad = c.uses.filter((l) => !new RegExp(`fishSeenAs\\(\\s*${esc(name)}(?![A-Za-z0-9_$])`).test(bareLines[l - 1] ?? ''))
    return bad.length > 0 ? `上游这里是 {T}（按代称填），桥 ${bad.join('、')} 行只认字面「他」（没经 fishSeenAs）` : ''
  }

  // ---------------------------------------------------------------- 查
  const rows = []
  const add = (r) => rows.push(r)
  const missingPkgs = Object.keys(pkgDirs).filter((p) => !existsSync(pkgDirs[p]))
  // 可选插件（豆包、表情包、梗百科）：没给它的目录、或给的 profile 里没装，桥认它的那几处在这台用不上，记「可选插件不在（不查）」，
  // 跳过、不算进退出码。dsh-fish、dsh-onebot-qq 不在照旧算「包不在」。单独给了 --painter 等却读不了的，前面已经按参数错退 2
  const optionalGone = (pkg) => OPTIONAL_PKGS.has(pkg) && missingPkgs.includes(pkg)
  const optionalRow = (pkg) => ({ verdict: OPTIONAL_GONE, ok: null, actual: pkgDirs[pkg] === NOT_GIVEN ? '没给这个包的目录' : '这个 profile 里没装' })
  const shortLines = (arr) => (arr.length <= 4 ? arr.join('、') : `${arr.slice(0, 3).join('、')} 等 ${arr.length} 处`)

  for (const a of ANCHORS) {
    const pkgLabel = PKG_LABEL[a.pkg]
    const base = { cat: '①', id: a.id, pkg: pkgLabel, src: a.files.join('、') }
    // 桥这一侧
    let texts = null // 要在上游找的字
    let bridgeAt = ''
    let drift = ''
    const b = a.bridge
    if (b.const !== undefined) {
      const c = bridgeConst(b.const)
      if (c === null || c.uses.length === 0) { add({ ...base, expect: '-', actual: '-', verdict: '桥已不用', ok: null, bridgeAt: c === null ? '没有这个常量' : `${c.line} 定义，没地方用` }); continue }
      bridgeAt = `${c.line} 定义 / 用在 ${shortLines(c.uses)}`
      const v = readValueAt(bridgeSrc, c.pos)
      const body = v === null ? null : v.kind === 'string' ? v.text : v.source
      if (body === null) drift = '桥里这个常量的值读不懂'
      else if (a.frags !== undefined || b.frags !== undefined) {
        const inBridge = b.inBridge ?? b.frags ?? a.frags
        const lost = inBridge.filter((f) => !body.includes(f.trimEnd()) && !body.includes(f))
        if (lost.length > 0) drift = `桥里的值不再含：${lost.join('、')}`
        texts = b.frags ?? a.frags
      } else if (v.kind !== 'string') drift = '桥里是正则，表里没给字面片段'
      else texts = [v.text]
    } else if (b.array !== undefined) {
      const arr = bridgeArrayFirsts(b.array)
      const hit = arr?.entries.find((e) => (e.value?.kind === 'string' ? e.value.text : e.value?.source ?? '').includes(b.match))
      if (arr === null || hit === undefined) { add({ ...base, expect: '-', actual: '-', verdict: '桥已不用', ok: null, bridgeAt: arr === null ? `没有 ${b.array}` : `${b.array} 里没有含「${b.match}」的那条` }); continue }
      bridgeAt = `${hit.line}（${b.array}）/ 用在 ${shortLines(arr.uses)}`
      const body = hit.value.kind === 'string' ? hit.value.text : hit.value.source
      if (b.frags !== undefined) {
        const lost = b.frags.filter((f) => !body.includes(f) && !body.includes(f.trim()))
        if (lost.length > 0) drift = `桥里那条不再含：${lost.join('、')}`
        texts = b.frags
      } else if (hit.value.kind !== 'string') drift = '桥里那条是正则，表里没给字面片段'
      else texts = [hit.value.text]
    } else if (b.literal !== undefined) {
      const where = linesOfLiteral((t) => t === b.literal || t.includes(b.literal))
      if (where.length === 0) { add({ ...base, expect: '-', actual: '-', verdict: '桥已不用', ok: null, bridgeAt: `桥里没有「${b.literal}」` }); continue }
      bridgeAt = `用在 ${shortLines(where)}`
      texts = a.frags ?? [b.literal]
    } else if (b.text !== undefined) {
      const at = []
      let k = -1
      while ((k = bridgeSrc.indexOf(b.text, k + 1)) >= 0) { const l = lineOf(bridgeSrc, k); if (!at.includes(l)) at.push(l) }
      if (at.length === 0) { add({ ...base, expect: '-', actual: '-', verdict: '桥已不用', ok: null, bridgeAt: `桥里没有「${b.text}」` }); continue }
      bridgeAt = `用在 ${shortLines(at)}`
      texts = a.frags ?? b.frags ?? [b.text]
    }
    // 某一条只归某一版起的桥认（bridgeHas：桥源码里要有这段字）。更早的桥没有它：这一行跳过（桥还没认这一种），不算表跟不上桥
    if (a.bridgeHas !== undefined && !bridgeSrc.includes(a.bridgeHas)) { add({ ...base, expect: '-', actual: `桥里没有「${a.bridgeHas.trim()}」：这一版桥还不认这一处`, verdict: '桥已不用', ok: null, bridgeAt }); continue }
    if (drift !== '') { add({ ...base, expect: '-', actual: drift, verdict: '表跟不上桥', ok: false, drift: true, bridgeAt }); continue }
    if (optionalGone(a.pkg)) { add({ ...base, expect: '-', ...optionalRow(a.pkg), bridgeAt }); continue }
    if (missingPkgs.includes(a.pkg)) { add({ ...base, expect: '≥1', actual: `包目录不在：${pkgDirs[a.pkg]}`, verdict: '包不在', ok: false, pkgMissing: true, bridgeAt }); continue }
    // 第 51 条：只在某个版本起 / 以前才查的
    { const gate = versionGate(a); if (gate !== '') { add({ ...base, expect: '-', actual: gate, verdict: a.since !== undefined && gate.endsWith('这一版还没有') ? '这一版还没有' : '这一版已不出（桥留着给旧版）', ok: null, bridgeAt }); continue } }
    // 上游这一侧
    const where = a.where ?? 'str'
    const fileGone = a.files.filter((f) => !existsSync(join(pkgDirs[a.pkg], f)))
    const short = (s) => (s.length > 18 ? s.slice(0, 16).replace(/\n/g, '⏎') + '…' : s.replace(/\n/g, '⏎'))
    const fails = [] // 「应该在却没找到」的理由
    const reviews = [] // 「逐行在，拼法要人看」的理由
    const wholeNotes = []
    let items = []
    let slotted = false // 第 51 条：只靠把 {T} 当「他」才数到
    if (a.whole !== undefined) {
      // 整段要逐字相同的锚点：按常量名在上游把整段拼回来再比（equals 相等 / includes 是它的一部分）。
      // 拼不回来（名字没了、定义了几处、值里夹了变量）时，退到「某一个字符串字面量就是 / 含这一整段」；还不行再逐行找，逐行都在也只给「拼法要人看」
      const t = texts[0]
      const wfiles = a.whole.file !== undefined ? [a.whole.file] : a.files
      const cmpOk = (s) => (a.whole.cmp === 'equals' ? s === t : s.includes(t))
      const cmpWord = a.whole.cmp === 'equals' ? '整段相等' : '整段含桥这一段'
      let got = null
      const why = []
      for (const rel of wfiles) {
        const abs = join(pkgDirs[a.pkg], rel)
        if (!existsSync(abs)) { why.push(`${rel} 不在`); continue }
        const v = upstreamConstValue(scanFile(abs), a.whole.name)
        if (v.text !== undefined) { got = { rel, ...v, text: fillSlot(a.pkg, v.text) }; if (a.pkg === 'fish' && v.text.includes(OWNER_SLOT)) slotted = true; break }
        why.push(v.missing ? `${rel.split('/').pop()} 里没有 ${a.whole.name}` : v.ambiguous ? `${rel.split('/').pop()} 里 ${a.whole.name} 定义了 ${v.ambiguous} 处` : `${rel.split('/').pop()} ${v.line} 行的 ${a.whole.name} 拼不回来`)
      }
      if (got !== null) {
        if (cmpOk(got.text)) wholeNotes.push(`按 ${a.whole.name}（${got.rel.split('/').pop()} ${got.line} 行）拼回来，${cmpWord}`)
        else fails.push(`按 ${a.whole.name}（${got.rel.split('/').pop()} ${got.line} 行）拼回来，不是${cmpWord}：${firstDiff(got.text, t, a.whole.cmp)}`)
      } else {
        const lit = wfiles.some((rel) => existsSync(join(pkgDirs[a.pkg], rel)) && scanFile(join(pkgDirs[a.pkg], rel)).strings.some((s) => cmpOk(s.text)))
        if (lit) wholeNotes.push(`${why.join('；')}；有一个字符串字面量${cmpWord}`)
        else {
          const parts = t.split('\n').filter((s) => s.trim() !== '')
          const byLine = parts.map((p) => a.files.reduce((x, f) => x + (countInFile(a.pkg, f, p, where) ?? 0), 0))
          if (byLine.every((x) => x > 0)) reviews.push(`${why.join('；')}；逐行 ${byLine.join('/')}（共 ${parts.length} 行），整段拼不回来`)
          else fails.push(`${why.join('；')}；逐行 ${byLine.join('/')}（共 ${parts.length} 行）`)
        }
      }
    } else {
      // 每段字在每个文件里几次（within 给了就只数那个函数里的）。多行的先找整段；整段没有就逐行找，逐行都在也只给「拼法要人看」
      for (const t of texts) {
        const per = a.files.map((f) => countInFile(a.pkg, f, t, where, a.within))
        if (t.includes('\n') && per.every((x) => !(x > 0))) {
          const parts = t.split('\n').filter((s) => s.trim() !== '')
          const byLine = parts.map((p) => a.files.reduce((x, f) => x + Math.max(0, countInFile(a.pkg, f, p, where, a.within) ?? 0), 0))
          items.push({ t, per, state: byLine.every((x) => x > 0) ? 'lines' : 'none', byLine })
        } else items.push({ t, per, state: (a.each ? per.every((x) => x > 0) : per.some((x) => x > 0)) ? 'found' : 'none' })
      }
      if (a.pkg === 'fish') slotted = texts.some((t) => a.files.some((f) => (countInFile(a.pkg, f, t, where, a.within) ?? 0) > Math.max(0, countInFile(a.pkg, f, t, where, a.within, true) ?? 0)))
      const fnGone = a.within !== undefined && items.some((it) => it.per.includes(-1))
      if (fnGone) fails.push(`没有函数 ${a.within}`)
      else {
        const lost = items.filter((it) => it.state === 'none')
        if (lost.length > 0) fails.push(items.length === 1 ? (lost[0].byLine !== undefined ? `整段 0；逐行 ${lost[0].byLine.join('/')}` : '') : `缺：${lost.map((it) => '「' + short(it.t) + '」').join('、')}`)
        for (const it of items.filter((x) => x.state === 'lines')) reviews.push(`「${short(it.t)}」整段 0；逐行 ${it.byLine.join('/')}（共 ${it.byLine.length} 行），拼法要人看`)
      }
    }
    // 附加检查（正则卡住的那几段、模板的接法、调用的写法）
    const extraOut = []
    for (const chk of a.extra ?? []) {
      const n = evalCheck(a.pkg, chk.file ?? a.files[0], chk)
      extraOut.push(`${checkLabel(chk)} ${checkResult(n, chk)}`)
      if (!(n > 0)) fails.push(`附加检查没过：${checkLabel(chk)}（${checkResult(n, chk)}）`)
    }
    let actual
    if (a.whole !== undefined) actual = [...wholeNotes, ...reviews, ...fails.filter((x) => !x.startsWith('附加检查'))].join('；')
    else if (items.length === 1) actual = a.files.map((f, fi) => `${f.split('/').pop()} ${items[0].per[fi] === null ? '无此文件' : items[0].per[fi] === -1 ? `没有函数 ${a.within}` : items[0].per[fi]}`).join('，')
    else actual = `${items.filter((it) => it.state !== 'none').length}/${items.length} 段在`
    if (a.within !== undefined && a.whole === undefined) actual += `（只数 ${a.within} 里的）`
    if (extraOut.length > 0) actual += `；附加：${extraOut.join('，')}`
    const expect = a.whole !== undefined
      ? `按 ${a.whole.name} 拼回来${a.whole.cmp === 'equals' ? '整段相等' : '整段含桥这一段'}`
      : `${a.each ? '每个文件' : ''}≥1${items.length > 1 ? `（${items.length} 段都要在）` : ''}${where === 'code' ? '，代码里' : ''}${extraOut.length > 0 ? `，附加 ${extraOut.length} 项都过` : ''}`
    // 第 51 条：只靠把 {T} 当「他」才数到的，桥那一侧得认得出别的代称
    if (fails.length === 0 && reviews.length === 0 && slotted && b.const !== undefined) {
      const gap = pronounGap(b.const)
      if (gap !== '') { add({ ...base, expect, actual: `${actual}；${gap}`, verdict: '上游按代称填，桥只认「他」', ok: false, bridgeAt }); continue }
      actual += '；上游这里是 {T}，桥按代称认'
    }
    if (fails.length > 0) {
      const more = fails.filter((x) => x !== '' && !actual.includes(x))
      if (more.length > 0) actual += `；${more.join('；')}`
      if (fileGone.length > 0) actual += `；文件不在：${fileGone.join('、')}`
      if (KNOWN_DEAD.has(a.id)) { add({ ...base, expect, actual, verdict: '已知死锚点', ok: null, knownDead: true, bridgeAt }); continue }
      if (a.optional) { add({ ...base, expect: '（兜底，不要求）', actual, verdict: '上游已不出（桥是兜底）', ok: null, bridgeAt }); continue }
      // 看看是不是挪到了别的文件
      const elsewhere = []
      const probes = a.whole !== undefined ? [texts[0]] : items.filter((x) => x.state === 'none').map((x) => x.t)
      for (const t of probes) {
        const probe = t.includes('\n') ? t.split('\n').find((s) => s.trim() !== '') : t
        for (const rel of pkgFiles(a.pkg)) {
          if (a.files.includes(rel)) continue
          if (countInFile(a.pkg, rel, probe, where) > 0 && !elsewhere.includes(rel)) elsewhere.push(rel)
        }
      }
      if (elsewhere.length > 0) add({ ...base, expect, actual: `${actual}；别处有：${elsewhere.slice(0, 4).join('、')}`, verdict: '换了文件，要看', ok: false, bridgeAt })
      else add({ ...base, expect, actual, verdict: '没找到', ok: false, bridgeAt })
      continue
    }
    if (reviews.length > 0) { add({ ...base, expect, actual, verdict: '逐行在，拼法要人看', ok: false, review: true, bridgeAt }); continue }
    add({ ...base, expect, actual, verdict: '在', ok: true, bridgeAt })
  }

  // FISH_WAKE_FIXES 里表里没覆盖的条
  {
    const arr = bridgeArrayFirsts('FISH_WAKE_FIXES')
    if (arr !== null) {
      const matches = ANCHORS.filter((a) => a.bridge.array === 'FISH_WAKE_FIXES').map((a) => a.bridge.match)
      for (const e of arr.entries) {
        const body = e.value?.kind === 'string' ? e.value.text : e.value?.source ?? ''
        if (!matches.some((m) => body.includes(m))) add({ cat: '表', id: `FISH_WAKE_FIXES 第 ${arr.entries.indexOf(e) + 1} 条`, pkg: 'dsh-fish', src: '-', expect: '表里有一行', actual: `桥 ${e.line} 行：${body.slice(0, 30)}`, verdict: '表里没有', ok: false, drift: true, bridgeAt: String(e.line) })
      }
    }
  }
  // 名字像锚点、表里没有的顶层常量
  {
    const covered = new Set(ANCHORS.map((a) => a.bridge.const ?? a.bridge.array).filter(Boolean))
    let m
    ANCHOR_NAME_RE.lastIndex = 0
    while ((m = ANCHOR_NAME_RE.exec(bridgeScan.bare)) !== null) {
      const name = m[1]
      if (covered.has(name) || Object.hasOwn(NOT_CHECKED, name)) continue
      add({ cat: '表', id: name, pkg: '-', src: '-', expect: '表里有一行，或列进 NOT_CHECKED', actual: '名字像锚点，表里没有', verdict: '表里没有', ok: false, drift: true, bridgeAt: `${lineOf(bridgeSrc, m.index)} 定义` })
    }
  }

  // ② 文件和导出
  const exportRe = (name) => new RegExp(`export\\s+(?:default\\s+)?(?:async\\s+)?function\\s*\\*?\\s*${esc(name)}\\b|export\\s+(?:const|let|var|class)\\s+${esc(name)}\\b|export\\s*\\{[^}]*\\b${esc(name)}\\b[^}]*\\}`)
  for (const f of FILES) {
    const base = { cat: '②', pkg: PKG_LABEL[f.pkg], src: f.file, bridgeAt: `用在 ${f.use}` }
    if (optionalGone(f.pkg)) { add({ ...base, id: f.file, expect: '-', ...optionalRow(f.pkg) }); continue }
    if (missingPkgs.includes(f.pkg)) { add({ ...base, id: f.file, expect: '在', actual: '包目录不在', verdict: '包不在', ok: false, pkgMissing: true }); continue }
    const abs = join(pkgDirs[f.pkg], f.file)
    if (f.dir) {
      const ok = existsSync(abs) && statSync(abs).isDirectory()
      add({ ...base, id: `${f.file}/（目录）`, expect: '目录在', actual: ok ? '在' : '不在', verdict: ok ? '在' : '没找到', ok })
      continue
    }
    if (f.checks !== undefined) {
      // 数据文件：上游还写不写这个文件名、桥读的字段还在不在
      for (const chk of f.checks) {
        const n = evalCheck(f.pkg, f.file, chk)
        const ok = n > 0
        add({ ...base, id: `${f.what}：${checkLabel(chk)}`, expect: '≥1', actual: `${f.file.split('/').pop()} ${checkResult(n, chk)}`, verdict: ok ? '在' : '没找到', ok })
      }
      continue
    }
    if (!existsSync(abs)) { add({ ...base, id: f.file, expect: `文件在，导出 ${f.exports.join('、')}`, actual: '文件不在', verdict: '没找到', ok: false }); continue }
    const { bare } = scanFile(abs)
    for (const name of f.exports) {
      const ok = exportRe(name).test(bare)
      add({ ...base, id: `${f.file.split('/').pop()} → ${name}`, expect: '导出', actual: ok ? '有' : '没有这个导出', verdict: ok ? '在' : '没找到', ok })
    }
  }

  // ③ 类的方法和字段
  for (const c of METHODS) {
    const base = { cat: '③', pkg: PKG_LABEL[c.pkg], src: c.file, bridgeAt: `用在 ${c.use}` }
    if (optionalGone(c.pkg)) { add({ ...base, id: c.cls, expect: '-', ...optionalRow(c.pkg) }); continue }
    if (missingPkgs.includes(c.pkg)) { add({ ...base, id: c.cls, expect: '在', actual: '包目录不在', verdict: '包不在', ok: false, pkgMissing: true }); continue }
    const abs = join(pkgDirs[c.pkg], c.file)
    const all = [...(c.methods ?? []).map((m) => ['method', m]), ...(c.fields ?? []).map((m) => ['field', m]), ...(c.code ?? []).map((m) => ['code', m]), ...(c.re ?? []).map((m) => ['re', m])]
    const scope = c.cls ?? c.file.split('/').pop()
    const label = (kind, m) => (kind === 're' ? `${scope} 里的 ${m[0]}` : `${scope}${kind === 'code' ? ' 里的 ' : '.'}${m}`)
    if (!existsSync(abs)) { for (const [kind, m] of all) add({ ...base, id: label(kind, m), expect: '在', actual: '文件不在', verdict: '没找到', ok: false }); continue }
    const { bare, nocomment } = scanFile(abs)
    let open = -1
    let close = bare.length
    if (c.cls !== null) {
      const cm = new RegExp(`\\bclass\\s+${esc(c.cls)}\\b[^{]*\\{`).exec(bare)
      if (cm === null) { for (const [kind, m] of all) add({ ...base, id: label(kind, m), expect: '在', actual: `没有 class ${c.cls}`, verdict: '没找到', ok: false }); continue }
      open = cm.index + cm[0].length - 1
      close = matchBracket(bare, open)
      if (close < 0) close = bare.length
    }
    const body = bare.slice(open + 1, close)
    const bodyNc = nocomment.slice(open + 1, close)
    // 只留类体第一层（方法体里的东西空掉）
    let top = ''
    let depth = 0
    for (const ch of body) {
      if (ch === '{' || ch === '(' || ch === '[') { if (depth === 0) top += ch; depth++; continue }
      if (ch === '}' || ch === ')' || ch === ']') { depth--; if (depth === 0) top += ch; continue }
      top += depth === 0 || ch === '\n' ? ch : ' '
    }
    for (const [kind, m] of all) {
      let ok
      let expect
      if (kind === 'method') {
        expect = '原型方法'
        ok = new RegExp(`(?:^|[\\s;}])(?:static\\s+)?(?:async\\s+)?(?:get\\s+|set\\s+)?\\*?\\s*${esc(m)}\\s*\\(`, 'm').test(top) && !new RegExp(`(?:^|[\\s;}])static\\s+(?:async\\s+)?${esc(m)}\\s*\\(`, 'm').test(top)
      } else if (kind === 'field') {
        expect = '字段'
        ok = new RegExp(`(?:^|[\\s;}])${esc(m)}\\s*[=;]`, 'm').test(top) || new RegExp(`this\\.${esc(m)}\\s*=(?!=)`).test(body) || new RegExp(`(?:^|[\\s;}])get\\s+${esc(m)}\\s*\\(`, 'm').test(top)
      } else if (kind === 'code') {
        expect = c.cls !== null ? '类里用到' : '文件里用到'
        ok = body.replace(/\s+/g, '').includes(m.replace(/\s+/g, ''))
      } else {
        expect = c.cls !== null ? '类里有这个写法' : '文件里有这个写法'
        ok = new RegExp(m[1]).test(bodyNc)
      }
      add({ ...base, id: label(kind, m), expect, actual: ok ? '有' : '没有', verdict: ok ? '在' : '没找到', ok })
    }
  }

  // ---------------------------------------------------------------- 输出
  const failed = rows.filter((r) => r.ok === false && !r.drift && !r.pkgMissing && !r.review)
  const drifted = rows.filter((r) => r.drift)
  const reviewed = rows.filter((r) => r.review)
  const knownDead = rows.filter((r) => r.knownDead)
  const pkgMiss = rows.filter((r) => r.pkgMissing)
  const skipped = rows.filter((r) => r.ok === null)
  const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ')
  console.log('# 锚点体检')
  console.log('')
  console.log(`- 桥：${bridgePath}（sha256 ${bridgeSha.slice(0, 16)}…，${bridgeSrc.split('\n').length - (bridgeSrc.endsWith('\n') ? 1 : 0)} 行）`)
  for (const p of Object.keys(pkgDirs)) console.log(`- ${PKG_LABEL[p]}：${pkgDirs[p]}（${pkgVersion(p) === null ? '没有 package.json / 目录不在' : pkgVersion(p)}）`)
  for (const n of notes) console.log(`- 注意：${n}`)
  console.log('- 宿主（DSH）的服务方法不在这里查。')
  console.log('')
  console.log('| 类 | 锚点名 | 包 | 来源文件 | 期望 | 实际 | 结论 | 桥里 |')
  console.log('|---|---|---|---|---|---|---|---|')
  for (const r of rows) console.log(`| ${r.cat} | ${cell(r.id)} | ${cell(r.pkg)} | ${cell(r.src)} | ${cell(r.expect)} | ${cell(r.actual)} | ${cell(r.verdict)} | ${cell(r.bridgeAt)} |`)
  console.log('')
  console.log(`合计 ${rows.length} 行：在 ${rows.filter((r) => r.ok === true).length}，应该在却没找到 ${failed.length}，逐行在、拼法要人看 ${reviewed.length}，表跟不上桥 / 表里没有 ${drifted.length}，包不在 ${pkgMiss.length}，` +
    `跳过 ${skipped.length}（桥已不用 ${skipped.filter((r) => r.verdict === '桥已不用').length}、已知死锚点 ${knownDead.length}、上游已不出 ${skipped.filter((r) => r.verdict === '上游已不出（桥是兜底）').length}、这一版还没有 ${skipped.filter((r) => r.verdict === '这一版还没有').length}、这一版已不出 ${skipped.filter((r) => r.verdict === '这一版已不出（桥留着给旧版）').length}、可选插件不在 ${skipped.filter((r) => r.verdict === OPTIONAL_GONE).length}）`)
  if (failed.length > 0) console.log(`没找到：${failed.map((r) => r.id).join('、')}`)
  if (knownDead.length > 0) console.log(`已知死锚点（不算进退出码）：${knownDead.map((r) => r.id).join('、')}`)
  if (reviewed.length > 0) console.log(`拼法要人看：${reviewed.map((r) => r.id).join('、')}`)
  if (drifted.length > 0) console.log(`体检要更新：${drifted.map((r) => r.id).join('、')}`)
  const code = failed.length > 0 ? 1 : (drifted.length > 0 || pkgMiss.length > 0 || reviewed.length > 0) ? 2 : 0
  console.log(`退出码 ${code}`)
  if (jsonOut !== null) {
    mkdirSync(dirname(jsonOut), { recursive: true })
    writeFileSync(jsonOut, JSON.stringify({
      at: new Date().toISOString(),
      bridge: { path: bridgePath, sha256: bridgeSha },
      packages: Object.fromEntries(Object.keys(pkgDirs).map((p) => [PKG_LABEL[p], { dir: pkgDirs[p], version: pkgVersion(p) }])),
      rows,
      exitCode: code,
    }, null, 2) + '\n', { flag: 'wx' })
  }
  // 不用 process.exit：Linux 上子进程的 stdout 是非阻塞的套接字，一百多次 console.log 之后直接退出，没送完的行会丢（表长到一百八十行左右时，摘要那几行就没了）
  process.exitCode = code
}

// ---------------------------------------------------------------- import 时只给表和词法扫描，不跑检查
export { ANCHORS, FILES, METHODS, KNOWN_DEAD, NOT_CHECKED, OPTIONAL_PKGS, ANCHOR_NAME_RE, scanJs, decodeJsString, readValueAt, regexGroupAlts, matchBracket, readStringExpr, upstreamConstValue, fnRange }
const isMain = (() => {
  try { return process.argv[1] !== undefined && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url)) } catch { return false }
})()
if (isMain) main()
