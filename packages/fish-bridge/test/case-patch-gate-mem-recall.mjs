// 桥第 41 条的几样，全用假宿主测（拿没有第 41 条的桥跑会按设计失败）——
//   B1 apply_patch 补丁正文里的路径过身份副本 / 账本那道门
//   B2 decompress 的 toFile 参数：她的工作区和帮手那边都不给用
//   B3 她的请求里已经写进历史的 Mem recall：从送出去的请求里拿掉
//   B4 「收到的话」只认 source.kind 'user'，并且要它自己的字能触发 Mem（提醒、运行时上下文、时间、叫醒、retry 引起的都丢）
//   B5 回忆按会话分开存、每个会话最多 8 块（满了新的丢）、过期从最后一次用到算 2 小时
//   B6 身份段讲 Mem 那段：照桌面 profile 的 cordis.patch.yml 里 nowledge-mem 的两个开关说（几种写法各起一份桥看）
//   B8 her_leave 那两行（装着的 dsh-fish 和 0.9.8 构建的 LETTER_BRIEF 原文）整行换；认不出照旧只换半句
//   B9 qzone_write 的说明：「claude:desk 上的 Claude」
//   B10 没有存档的 retry：帮手、眼耳嘴的拒绝话照实说分不清
//   B12 工作区里按旧「他」写法还原桥字的两个脚本，两种写法都认（只看脚本里的正则，和桥无关）
//   B14 头注释第 41 条
// 冒充兔的记号和 qzone_write 的拒绝话在 case-owner-mark-labels.mjs；豆包那句在 case-doubao.mjs 的 p6、p7。
// 用法：NOWLEDGE_DIR=<nowledge 包目录> FISH_DIR=<dsh-fish 包目录> node case-patch-gate-mem-recall.mjs <local-bridge 副本> <临时目录>   （只拿副本跑：开头删掉副本旁边的 local-bridge.*.json）
import { need } from './_lib/upstream.mjs'
import { mkdirSync, writeFileSync, rmSync, readdirSync, readFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { homedir } from 'node:os'
const [pluginPath, tmp] = process.argv.slice(2)
if (!pluginPath || !tmp) throw new Error('usage: node case-patch-gate-mem-recall.mjs <bridge copy> <tmp dir>')
rmSync(tmp, { recursive: true, force: true })
const PDIR = dirname(pluginPath)
for (const f of readdirSync(PDIR)) if (f.startsWith('local-bridge.') && f !== 'local-bridge.mjs') rmSync(join(PDIR, f), { force: true })
process.on('exit', () => { try { rmSync(join(PDIR, 'local-bridge.helper.json'), { force: true }) } catch { /* 尽力 */ } })
const HERE = dirname(fileURLToPath(import.meta.url))
const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish'), FISH = join(FISHROOT, 'home')
mkdirSync(FISH, { recursive: true }); mkdirSync(join(DSH, 'media', 'onebot'), { recursive: true }); mkdirSync(join(DSH, 'helper'), { recursive: true })
mkdirSync(join(DSH, 'profiles', 'desktop'), { recursive: true })
{ const nw_ = need('NOWLEDGE_DIR'); const to_ = join(DSH, 'profiles', 'desktop', 'node_modules', 'nowledge-mem-deepseek-harness'); if (existsSync(join(nw_, 'src', 'recall.js'))) { const { copyFileSync: cp_ } = await import('node:fs'); mkdirSync(join(to_, 'src'), { recursive: true }); cp_(join(nw_, 'src', 'recall.js'), join(to_, 'src', 'recall.js')); cp_(join(nw_, 'package.json'), join(to_, 'package.json')) } } // nowledge 照真部署的样子放进测试的 profile（桥从那里现读触发词表）
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
writeFileSync(join(FISHROOT, 'events.jsonl'), '{}\n')
writeFileSync(join(FISHROOT, 'config.json'), '{}')
writeFileSync(join(FISH, '她的身份.md'), '# 身份\n')
writeFileSync(join(DSH, 'media', 'onebot', 'chat-sessions.json'), '{}')
// 帮手会话已经建过（第 12 条读这份）
writeFileSync(join(PDIR, 'local-bridge.helper.json'), JSON.stringify({ wsId: 'ws-helper', sessionId: 'session-helper', createdAt: new Date().toISOString(), model: null, last: '' }))
const YML = join(DSH, 'profiles', 'desktop', 'cordis.patch.yml')
const yml = (recall, sync, extra = '') => [
  '# Your patch layer for this dsh profile',
  '- id: agent-default-model',
  '  name: "@deepseek-ai/dsh-agent-default-model"',
  '  config:',
  '    provider: deepseek-account',
  '    recallOnPrompt: false # 别的条目里同名的键不算',
  '- id: nowledge-mem',
  '  name: nowledge-mem-deepseek-harness',
  extra,
  '  config:',
  '    cliPath: C:/Users/x/.local/bin/nmem.exe',
  '    contextOnSessionStart: true',
  `    recallOnPrompt: ${recall}`,
  `    syncOnTurnEnd: ${sync}`,
  '- id: nowledge-mem-mcp',
  "  name: '@deepseek-ai/dsh-mcp-client'",
  '  config:',
  '    serverName: nowledge_mem',
  '    syncOnTurnEnd: false',
  '',
].filter((x) => x !== null).join('\r\n')
writeFileSync(YML, yml('true', 'true'))
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT; process.env.DSH_MEME_HOME = tmp
globalThis.setInterval = () => 0
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }
const src = readFileSync(pluginPath, 'utf8')
const status = () => JSON.parse(readFileSync(join(PDIR, 'local-bridge.status.json'), 'utf8'))

const MEM = ['memory_search', 'memory_add', 'memory_update', 'thread_search'].map((n) => 'mcp__nowledge_mem__' + n)
const VISIBLE = ['read', 'write', 'apply_patch', 'decompress', 'her_recall', 'growth_commit', 'her_leave', 'screen_look', 'hear_now', 'hear_recent', 'hearing', 'mouth_say', ...MEM]
const prompts = []
const sc = { prompt: async (req) => { prompts.push(req) }, create: async () => ({ sessionId: 'session-helper' }), rename: async () => {} }
const reg = { create: async () => ({ id: 'ws-helper' }), get: () => ({ sessionIds: ['session-helper'] }), archivedSessionIds: [] }
const mkAgent = (id, cwd, extra = {}, registered = null) => {
  const a = { session: { id, header: { cwd, ...extra } } }
  a.ctx = { tools: { guard: () => () => {}, restrict: () => () => {}, view: () => ({ visible: new Map(VISIBLE.map((n) => [n, {}])), restrictableNames: new Set(VISIBLE) }), get: () => undefined, register: (t) => { if (registered && t?.name) registered.set(t.name, t); return () => {} } }, on: () => {} }
  return a
}
/** 装一份桥（每次是新的模块实例：第二份起模拟 DSH 重启） */
const boot = async () => {
  const l = {}; let guardFn = null; const registered = new Map()
  const streamHooks = []; const sent = []
  const run = (options) => {
    const chain = [...streamHooks]
    const next = () => { const h = chain.shift(); return h ? h(options, next) : (sent.push(options), 'stream') }
    return next()
  }
  const llm = { stream: (o) => run(o) }
  const tools = { guard: (fn) => { guardFn = fn; return () => {} }, restrict: () => () => {}, view: () => ({ visible: new Map(VISIBLE.map((n) => [n, {}])), restrictableNames: new Set(VISIBLE) }), get: () => undefined, register: () => () => {} }
  const ctx = {
    tools,
    get: (n) => (n === 'sessionController' ? sc : n === 'workspaceRegistry' ? reg : undefined),
    on: (ev, fn, opts) => { const arr = (l[ev] ??= []); if (opts?.prepend) arr.unshift(fn); else arr.push(fn) },
    effect: (fn) => fn(),
    inject: (deps, cb) => { if (deps.includes('llm')) cb({ llm, on: (ev, fn, opts) => { if (ev === 'llm/stream') { if (opts?.prepend) streamHooks.unshift(fn); else streamHooks.push(fn) } } }) },
    logger: { warn: () => {}, info: () => {} },
  }
  const mod = await import(pathToFileURL(pluginPath).href + '?t=' + Date.now() + Math.random())
  mod.apply(ctx)
  await sleep(60)
  const main = mkAgent('session-main', FISH, {}, registered)
  return { l, guard: (name, args, agent = main) => guardFn({ name, arguments: args, agent }), main, registered, run, sent, created: (agent) => (l['agent/created'] ?? []).forEach((fn) => fn({ agent })), emitTo: (sid, type, data = {}) => { for (const fn of l['session/event'] ?? []) fn({ id: sid }, { type, data }) } }
}

const A = await boot()
// 假的 nowledge：插件加载时就注册（prepend），桥的过滤等第一个 agent 建出来再 prepend，排在它外面。
// 假 nowledge 的搜索词照 0.1.7：这一步所有不是它自己的消息的字拼起来。0.2.0 只拿 source.kind 'user' 的字（transcript.js isHumanInput），
// 这里照旧什么都拿，是故意的：测桥那几道防守。触发判断用 nowledge 自己的 recall.js（只读 import，它不依赖宿主）：
// 用 NOWLEDGE_DIR 给的包目录（比如拆开的新包）里的 recall.js，包里没有就报错；下面抄的两张词表只用来认出它是哪一版
const NW_DIR = need('NOWLEDGE_DIR')
const RECALL_JS = join(NW_DIR, 'src', 'recall.js')
if (process.env.NOWLEDGE_DIR && !existsSync(RECALL_JS)) throw new Error('NOWLEDGE_DIR 里没有 src/recall.js：' + RECALL_JS)
const NW_VERSION = (() => { try { return JSON.parse(readFileSync(join(NW_DIR, 'package.json'), 'utf8')).version } catch { return '?' } })()
// 抄下的两张词表：0.2.0（上游提交 587894ae，英文整词、中文子串）是现在的；0.1.7 只用来认出装着的是哪一版
const WORDS_020 = /\b(?:remember(?:s|ed|ing)?|memor(?:y|ies)|mem|nowledge|contexts?|previous(?:ly)?|prior|histor(?:y|ies)|continue[sd]?|recall(?:s|ed|ing)?|decisions?|release[sd]?|regressions?|connectors?|plugins?|threads?)\b|记忆|上下文|继续|之前|历史|决策|发布|回归|插件|连接器/iu
const WORDS_017 = /remember|memory|mem|nowledge|context|previous|prior|history|continue|recall|decision|release|regression|connector|plugin|thread|记忆|上下文|继续|之前|历史|决策|发布|回归|插件|连接器/iu
let shouldRecall = (prompt, pattern) => { const t = prompt.trim(); if (t === '' || /^[\s\p{P}]*(?:continue|go on|keep going|carry on|继续|接着|繼續)[\s\p{P}]*$/iu.test(t)) return false; pattern.lastIndex = 0; return pattern.test(t) }
let PATTERN = WORDS_020
let realWords = null
if (existsSync(RECALL_JS)) {
  const r = await import(pathToFileURL(RECALL_JS).href)
  shouldRecall = r.shouldRecallForPrompt
  PATTERN = new RegExp(r.DEFAULT_PROMPT_RECALL_PATTERN, 'iu')
  realWords = r.DEFAULT_PROMPT_RECALL_PATTERN
  console.log(`  (触发词用 nowledge ${NW_VERSION} 的 recall.js：${RECALL_JS})`)
}
const textOf = (m) => (Array.isArray(m?.content) ? m.content : []).map((b) => (b?.type === 'text' ? b.text : '')).filter((t) => t.trim() !== '').join('\n')
let recallSeq = 0
A.l['agent/pre-step'] ??= []
A.l['agent/pre-step'].unshift(async (_p, next) => {
  const d = await next()
  const query = d.messages.filter((m) => !String(m?.source?.kind ?? '').startsWith('plugin:')).map(textOf).filter((t) => t !== '').join('\n\n').trim()
  if (!shouldRecall(query, PATTERN)) return d
  recallSeq += 1
  return { kind: 'enter', messages: [...d.messages, Object.freeze({ id: `recall-${recallSeq}`, role: 'user', content: Object.freeze([Object.freeze({ type: 'text', text: `Nowledge Mem recall for this DSH turn.\nQuery: ${query.slice(0, 30)}\n\n1. 记下的事 #${recallSeq}` })]), source: Object.freeze({ kind: 'plugin:nowledge-mem', form: 'recall' }) })] }
})
const other = mkAgent('session-other', join(tmp, 'elsewhere'))
const fish2 = mkAgent('session-fish2', join(FISH, 'sub'))
mkdirSync(join(FISH, 'sub'), { recursive: true })
const helperAgent = mkAgent('session-helper', join(DSH, 'helper'))
const helperSub = mkAgent('session-helper-sub', join(tmp, 'elsewhere'), { parentSession: 'session-helper' })
for (const a of [A.main, other, fish2, helperAgent]) A.created(a)
// 状态文件只在有些事件上写：读之前让桥写一次（建一个别处的 agent，它会立即写状态）
let flushN = 0
const statusA = () => { A.created(mkAgent(`session-flush-${++flushN}`, join(tmp, "elsewhere"))); return status() }

// ---- B14 头注释 ----
ok(src.includes('FISH_PATCH_HEAD') && src.includes('DECOMPRESS_TOFILE_REASON'), 'n) 第 41 条那几样都在（头注释那半作废：公开版头注释是重写的）')

// ---- B1 apply_patch ----
const P = (...lines) => ['*** Begin Patch', ...lines, '*** End Patch'].join('\n')
const ID_REASON = '这个文件你能读，不能写：它是 dsh-fish 写的。'
const FILE_REASON = '这个文件不对你开放。'
ok(A.guard('apply_patch', { input: P('*** Update File: 她的身份.md', '@@', '-# 身份', '+# 我自己写的身份') }) === ID_REASON, 'a) apply_patch 改身份副本：拒（和 write / edit 一样的理由）')
ok(A.guard('apply_patch', { input: P('*** Add File: ..\\config.json', '+{}') }) === FILE_REASON, 'a2) Add File 写到 home 外面的账本（..\\）：拒')
ok(A.guard('apply_patch', { input: P('*** Delete File: ' + join(FISHROOT, 'events.jsonl')) }) === FILE_REASON, 'a3) Delete File 删账本（绝对路径）：拒')
ok(A.guard('apply_patch', { input: P('*** Update File: notes.md', '*** Move to: ../home.json', '@@', '-a', '+b') }) === FILE_REASON, 'a4) Update File 在 home 里、Move to 挪到账本：拒')
ok(A.guard('apply_patch', { input: '*** begin patch\r\n  *** update   FILE:   她的身份.md.  \r\n@@\r\n-a\r\n+b\r\n*** End Patch\r\n' }) === ID_REASON, 'a5) 大小写、空白、CRLF、末尾的点：照样认出是身份副本')
ok(A.guard('apply_patch', { input: P('*** Add File: \\\\?\\' + join(FISH, 'x.md'), '+x') })?.includes('盘符') === true, 'a6) \\\\?\\ 开头的路径：拒（理由和别的文件工具一样）')
ok(A.guard('apply_patch', { input: P('*** Add File: notes/today.md', '+今天', '*** Update File: 日记.md', '@@', '-a', '+b', '*** Delete File: old.md') }) === undefined, 'a7) 都在 home 里：放行')
ok(A.guard('apply_patch', { input: P('*** Update File: 她的身份.md', '@@', '-a', '+b') }, other) === undefined, 'a8) 别的工作区的会话：不管')
ok(A.guard('apply_patch', JSON.stringify({ input: P('*** Delete File: ../config.json') })) === FILE_REASON, 'a9) 参数是 JSON 字符串：照样认')
ok(A.guard('apply_patch', { input: P('*** Update File: notes.md', '@@', ' *** Delete File: ../config.json', '+b') }) === FILE_REASON, 'a10) 正文里碰巧有这种行（这里是一行上下文）：宁可多拦')
ok((statusA().fishFileBlocked ?? 0) >= 8, `a11) 计数在 status.fishFileBlocked（${status().fishFileBlocked}）`)

// ---- B2 decompress 的 toFile ----
const DEC = 'decompress 带 toFile 在这里不开'
ok(String(A.guard('decompress', { blockId: 'b1', toFile: 'C:/tmp/out.md' }) ?? '').startsWith(DEC), 'b) 她：decompress 带 toFile 拒')
ok(String(A.guard('decompress', { blockId: 'b1', toFile: join(FISH, 'x.md') }) ?? '').startsWith(DEC), 'b2) 写到她自己 home 里也拒（toFile 由代理进程写，哪道门都管不到）')
ok(A.guard('decompress', { blockId: 'b1' }) === undefined && A.guard('decompress', { blockId: 'b1', toFile: '  ' }) === undefined && A.guard('decompress', { blockId: 'b1', toFile: null }) === undefined, 'b3) 不带 toFile（空的、null）：照常')
ok(String(A.guard('decompress', JSON.stringify({ blockId: 'b1', toFile: 'x.md' })) ?? '').startsWith(DEC), 'b4) 参数是 JSON 字符串：照样认')
ok(String(A.guard('decompress', { blockId: 'b1', toFile: 'x.md' }, fish2) ?? '').startsWith(DEC), 'b5) 她工作区里别的会话：也拒')
ok(String(A.guard('decompress', { blockId: 'b1', toFile: 'x.md' }, helperAgent) ?? '').startsWith(DEC), 'b6) 帮手会话（这一轮不是她托的也一样）：拒')
ok(String(A.guard('decompress', { blockId: 'b1', toFile: 'x.md' }, helperSub) ?? '').startsWith(DEC), 'b7) 帮手开的子代理（工作目录在别处，顺着 parentSession 认）：拒')
ok(A.guard('decompress', { blockId: 'b1', toFile: 'x.md' }, other) === undefined, 'b8) 别的会话：不管')
ok(statusA().toFileBlocked === 6, `b9) 计数 status.toFileBlocked（${status().toFileBlocked}）`)

// ---- B3 / B4 / B5 Mem 的回忆 ----
const preStep = (agent, messages) => {
  const chain = A.l['agent/pre-step']
  const run = (i) => (i < chain.length ? chain[i]({ agent, messages: [], signal: new AbortController().signal }, () => run(i + 1)) : Promise.resolve({ kind: 'enter', messages }))
  return run(0)
}
const U = (id, text, kind = 'user') => Object.freeze({ id, role: 'user', content: Object.freeze([Object.freeze({ type: 'text', text })]), source: Object.freeze({ kind, rpcId: `sys-im-qq-1-${id}-m` }) })
const S = (text) => Object.freeze({ role: 'system', content: [{ type: 'text', text }], source: { kind: 'system-prompt' } })
const req = (sessionId, messages) => Object.freeze({ provider: 'deepseek-account', model: 'deepseek-flash', messages: Object.freeze(messages), sessionId })
const recallBlocks = (m) => (m?.content ?? []).filter((b) => b?.type === 'text' && b.text.startsWith('Nowledge Mem recall'))
const findMsg = (r, id) => r.messages.find((m) => m.id === id)
const hasRecall = (d) => d.messages.some((m) => m?.source?.form === 'recall')
const sys = S('system prompt')
// rc.2 真宿主的几种形状：repeat-tool-reminder 的提醒（GENTLE_REMINDER 原文）、换了版的运行时上下文、dsh-time-context、dsh-fish 的叫醒、retry
const GENTLE = 'You are repeating the exact same tool call with identical arguments. Carefully analyze the previous result before calling again: if the task is not complete, try a different approach or different arguments instead of repeating the call.'
const reminder = (id) => Object.freeze({ id, role: 'user', content: Object.freeze([Object.freeze({ type: 'text', text: GENTLE })]), source: Object.freeze({ kind: 'repeat-tool-reminder' }) })
const rc2 = (id) => Object.freeze({ id, role: 'user', content: [{ type: 'text', text: '<system-reminder>\nThe following information describes your current session. It replaces earlier versions of this context.\n</system-reminder>' }], source: { kind: 'runtime-context', form: 'snapshot' } })
const timeCtx = (id) => Object.freeze({ id, role: 'user', content: [{ type: 'text', text: 'Current time: 2026-11-12 10:00 (Asia/Tokyo). Since the previous step context: 3 minutes.' }], source: { kind: 'time-context', form: 'snapshot', sections: [] } })
const wake = (id) => Object.freeze({ id, role: 'user', content: [{ type: 'text', text: ' ' }], source: { kind: 'fish-wake' } })
const retryMsg = (id) => Object.freeze({ id, role: 'user', content: [], source: { kind: 'retry', rpcId: 'ui-retry-1', clientTimeZone: 'Asia/Tokyo' } })
// 第 45 条：桥里照抄的词表从桥源码里抽出来，和这份 nowledge 自己的比（绊线两个方向都响：桥旧包新、桥新包旧都败）
const bridgeWords = src.match(/^const MEM_RECALL_WORDS = \/(.*)\/([a-z]*)\r?\n/m) ?? (() => { const w_ = statusA().memRecallWords; return w_?.state === 'on' && typeof w_.source === 'string' ? [null, w_.source, w_.flags] : null })() // 公开版没有照抄的字面量：从 status 取桥读到的那张
ok(bridgeWords !== null && (realWords === null ? bridgeWords[1] === WORDS_020.source : new RegExp(realWords, 'iu').source === bridgeWords[1]),
  `c0) ${realWords === null ? '没有 nowledge：桥里照抄的词表和这里抄下的 0.2.0 那张一样' : `nowledge ${NW_VERSION} 的词表和桥里照抄的那张（MEM_RECALL_WORDS）一样`}`)
ok(bridgeWords?.[2] === 'iu', 'c0b) 桥里有照抄的词表（MEM_RECALL_WORDS，标志 iu）')
const st0 = statusA()
const steps = [
  ['r1', [reminder('rem1')]],
  ['r2', [U('u1', '晚上吃啥'), reminder('rem2')]],
  ['r3', [U('u2', '晚上吃啥'), rc2('rc1')]],
  ['r4', [U('u3', '早'), timeCtx('tc1')]],
  ['r5', [wake('wk1'), reminder('rem3')]],
  ['r6', [retryMsg('rt1'), reminder('rem4')]],
]
for (const [, msgs] of steps) {
  const d = await preStep(A.main, msgs)
  if (hasRecall(d)) ok(false, '    （这一步回忆还在要写进会话的消息里）')
}
const u4 = U('u4', '你还记得之前那个插件吗')
await preStep(A.main, [u4, reminder('rem5')])
const all = [sys, ...steps.flatMap(([, m]) => m), u4, reminder('rem5')]
A.sent.length = 0
A.run(req('session-main', all))
const withR = A.sent[0].messages.filter((m) => recallBlocks(m).length > 0).map((m) => m.id)
ok(JSON.stringify(withR) === '["u4"]', `c) 只有收到的话自己触发的那块接上了（接在 ${withR.join(',') || '没有'} 后面）：提醒、运行时上下文、时间、叫醒、retry 引起的都没带`)
const st1 = statusA()
ok(st1.memRecallToolDropped === undefined, `c2) 这一步没有收到的话（只有提醒、叫醒、retry）：照样丢掉；第 47 条起不再单记 memRecallToolDropped，和下一条一起记在 memRecallNotHeard（${st1.memRecallToolDropped}）`)
ok((st1.memRecallNotHeard ?? 0) === 6, `c3) 有收到的话、但它自己的字触发不了（提醒、换版的运行时上下文、时间引起的），加上上一条没有收到的话的 3 块：丢掉（memRecallNotHeard ${st1.memRecallNotHeard}）`)
ok(st1.memRecallKept === 1, `c4) 只记下了一块（memRecallKept ${st1.memRecallKept}）`)
A.emitTo('session-main', 'turn/end')

// B3：已经写进历史的回忆（nowledge 排到过滤外面以后写进去的）
const leaked = Object.freeze({ id: 'leak1', role: 'user', content: [{ type: 'text', text: 'Nowledge Mem recall for this DSH turn.\nQuery: 之前\n\n1. 旧的' }], source: { kind: 'plugin:nowledge-mem', form: 'recall' } })
const snapMsg = Object.freeze({ id: 'snap1', role: 'user', content: [{ type: 'text', text: 'Nowledge Mem Context Bundle for this DSH session.' }], source: { kind: 'plugin:nowledge-mem', form: 'snapshot', sections: [] } })
const h1 = U('h1', '早')
A.sent.length = 0
const rLeak = req('session-main', [sys, snapMsg, h1, leaked, Object.freeze({ id: 'a1', role: 'assistant', content: [{ type: 'text', text: '早呀' }] })])
A.run(rLeak)
ok(A.sent[0] !== rLeak && !A.sent[0].messages.some((m) => m.id === 'leak1') && A.sent[0].messages.some((m) => m.id === 'snap1') && rLeak.messages.length === 5, 'd) 她的请求里已经在历史里的 recall：送出去的请求里拿掉（开场的上下文包留着，原请求没动）')
ok(statusA().memRecallLeaked === 1, `d2) 计数 memRecallLeaked（${status().memRecallLeaked}）`)
A.sent.length = 0
const rLeak2 = req('session-fish2', [sys, h1, leaked])
A.run(rLeak2)
ok(!A.sent[0].messages.some((m) => m.id === 'leak1'), 'd3) 她工作区里别的会话的请求（历史不到 20 条）：也拿掉')
A.sent.length = 0
const rOther = req('session-other', [sys, h1, leaked])
A.run(rOther)
ok(A.sent[0] === rOther, 'd4) 别的会话的请求：原样交出去')

// B5：按会话分开、每个会话最多 8 块、满了新的丢（不挤旧的）
const stF = statusA().memRecallFull ?? 0
for (let i = 0; i < 10; i++) await preStep(A.main, [U(`m${i}`, `之前的第 ${i} 件`)])
await preStep(fish2, [U('f0', '之前那个插件')])
const ten = Array.from({ length: 10 }, (_v, i) => U(`m${i}`, `之前的第 ${i} 件`))
A.sent.length = 0
A.run(req('session-main', [sys, ...ten]))
const ids1 = A.sent[0].messages.filter((m) => recallBlocks(m).length > 0).map((m) => m.id)
ok(JSON.stringify(ids1) === JSON.stringify(['m0', 'm1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7']), `e) 一个会话最多 8 块，满了后来的丢掉、先来的不掉（${ids1.join(',')}）`)
ok((statusA().memRecallFull ?? 0) - stF === 2, `e2) 丢掉的计数 memRecallFull（+${(status().memRecallFull ?? 0) - stF}）`)
A.sent.length = 0
A.run(req('session-fish2', [sys, U('f0', '之前那个插件')]))
ok(recallBlocks(findMsg(A.sent[0], 'f0')).length === 1, 'e3) 她工作区里另一条会话的回忆另记一份，不挤她那条的')
A.emitTo('session-fish2', 'turn/end')
A.sent.length = 0
const rF = req('session-fish2', [sys, U('f0', '之前那个插件')])
A.run(rF)
A.run(req('session-main', [sys, ...ten]))
ok(A.sent[0] === rF && recallBlocks(findMsg(A.sent[1], 'm0')).length === 1, 'e3b) 那条会话 turn/end：只清它自己的，她那条的还在')
// 过期从最后一次用到算：一轮里隔 90 分钟的两步都还带着；最后一次用到以后 2 小时多就不带了
const realNow = Date.now
let shift = 0
Date.now = () => realNow() + shift
shift = 90 * 60_000
A.sent.length = 0
A.run(req('session-main', [sys, ...ten]))
ok(recallBlocks(findMsg(A.sent[0], 'm0')).length === 1, 'e4) 记下 90 分钟后的下一步（同一轮）：照样带着（以前 30 分钟就掉了）')
shift = 180 * 60_000
A.sent.length = 0
A.run(req('session-main', [sys, ...ten]))
ok(recallBlocks(findMsg(A.sent[0], 'm0')).length === 1, 'e5) 记下 3 小时、离上一次用到 90 分钟：照样带着')
shift = 180 * 60_000 + 125 * 60_000
A.sent.length = 0
const rOld = req('session-main', [sys, ...ten])
A.run(rOld)
ok(A.sent[0] === rOld, 'e6) 离最后一次用到超过 2 小时：不带了')
Date.now = realNow
A.emitTo('session-main', 'turn/end')

// ---- B6 身份段讲 Mem 的那段（这一份桥起来时 yml 里两个开关都是 true）----
const identityOf = async (B, brief = '') => {
  const identity = ['## 你是谁', '你是大肥鱼。', brief, '屋里只有这几样，不是被谁拿走了；别的东西伸手也够不着。'].join('\n')
  const asm = await B.l['system-prompt/assemble'][0](null, { agent: B.main }, async () => ({ sections: [{ name: 'fish:identity', text: identity }], contexts: [], tools: [], variables: {} }))
  return asm.sections.find((s) => s.name === 'fish:identity').text
}
const memOf = (t) => (t.includes('还有一本叫 Nowledge Mem') ? t.slice(t.indexOf('还有一本叫 Nowledge Mem')) : '')
const SAVE_ON = '每一轮结束，这一轮收到的话，和你在桌面这个对话里直接写的回话（那一步没调工具的），会自动存进 Mem；你用 im_send 发出去的话不单独存，不过群里叫到你时附来的「群里前面这几句」里要是带着你说过的话（标「你」的那几行），会跟着那条消息一起存进去。'
const RECALL_ON = '有时候这一轮收到的话前面会附上几条记录（英文开头 Nowledge Mem recall）：是 Mem 按这一轮收到的话，从已经记下的东西里搜出来的。这一轮结束它们就不在上下文里了，记下的东西本身还在 Mem 里。'
let memPart = memOf(await identityOf(A))
ok(memPart.includes(SAVE_ON), 'f) 两个开关开着：说会自动存，存的是收到的话和她直接写的回话，im_send 发出去的不存')
ok(memPart.includes(RECALL_ON), 'f2) 说回忆是什么：Mem 按这一轮收到的话从记下的东西里搜的，这一轮结束就不在上下文里，记下的还在')
ok(memPart.includes('thread_search 找存进 Mem 的对话原文') && !memPart.includes('2026-11-06') && !memPart.includes('没存'), 'f3) thread_search 那句不再说「11-06 到 11-12 没存」')
ok(!memPart.includes('想留下就自己 memory_add') && !memPart.includes('按那句话') && !memPart.includes('他'), 'f4) 不叫她再 memory_add 一遍、不说「按那句话」、没有「他」')
ok(JSON.stringify(status().memSwitches) === JSON.stringify({ recall: true, sync: true, pattern: false }), `f5) status.memSwitches（${JSON.stringify(status().memSwitches)}）`)

// nowledge 本地版写了 captureTools：写了哪几样，身份段就说哪几样会存
for (const [tools, has, not] of [
  ['im_send,live_say,mc_chat', '直接写的、im_send 发的、直播里念的、Minecraft 公屏上打的）会自动存进 Mem', ['不单独存']],
  ['im_send', '直接写的、im_send 发的）会自动存进 Mem', ['不单独存', '直播里念的', 'Minecraft']],
  ['"live_say"', '直接写的、直播里念的）会自动存进 Mem。你用 im_send 发出去的话不单独存。', ['im_send 发的', 'Minecraft']],
]) {
  const lines = yml('true', 'true').split('\r\n')
  lines.splice(lines.indexOf('    syncOnTurnEnd: true') + 1, 0, '    captureTools: ' + tools)
  writeFileSync(YML, lines.join('\r\n'))
  const speaking = memOf(await identityOf(await boot()))
  ok(speaking.includes(has) && !not.some((w) => speaking.includes(w)), `f6) captureTools 写 ${tools}：只说这几样会存`)
}

// ---- B8 her_leave（装着的 dsh-fish、0.9.8 构建的 LETTER_BRIEF 原文：只读源码文字，不跑它的代码）----
const briefOf = (file) => {
  if (!existsSync(file)) return null
  const t = readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
  const at = t.indexOf('export const LETTER_BRIEF = [')
  if (at < 0) return null
  // 第 51 条：1.0 起原文里指兔的地方是 {T}，dsh-fish 出口按代称填；这里按她的代称「她」填好再喂（0.9.9 的原文没有 {T}，不变）
  return [...t.slice(at, t.indexOf("].join('\\n')", at)).matchAll(/^ {2}'([^'\n]*)',$/gm)].map((x) => x[1]).join('\n').replaceAll('{T}', '她')
}
const NEW1 = '你还有一个工具 her_leave，可以留一句话给兔——兔不在的时候也留着，兔偶尔会看。'
const NEW2 = '什么时候想起它——有一句话想留给兔，又不想非等兔先开口的时候。'
const briefs = [
  ['装着的 dsh-fish', join(need('FISH_DIR'), 'lib', 'persona.js')],
]
let briefSeen = 0
for (const [label, file] of briefs) {
  const brief = briefOf(file)
  if (brief === null) { console.log(`  (${label} 不在，跳过)`); continue }
  briefSeen += 1
  const out = await identityOf(A, brief)
  ok(out.includes(NEW1 + '\n' + NEW2) && !out.includes('他回来') && !out.includes('给他——') && !out.includes('他不在的时候'), `g) ${label}的 her_leave 两行整行换成兔、偶尔会看`)
}
const fallbackBrief = '你还有一个工具 her_leave，可以留一句话给他——他不在的时候也留着，他回来会看到。\n上游改过的第二行。'
const outFb = await identityOf(A, fallbackBrief)
ok(outFb.includes('可以留一句话给他——兔不在的时候也留着，兔偶尔会看。\n上游改过的第二行。'), 'g2) 两行连着认不出（第二行上游改了）：照旧只换上面那半句，别的不动')
ok(briefSeen > 0 || src.includes('FISH_LEAVE_LINES_SEEN'), 'g3) 至少核了一份上游原文（都不在就只看桥里有没有这一招）')

// ---- B9 qzone_write 的说明 ----
const qz = A.registered.get('qzone_write')
ok(qz !== undefined && qz.description.includes('claude:desk 上的 Claude 都算别人') && !qz.description.includes('桌上那位'), 'h) qzone_write 的说明：「桌上那位」改成「claude:desk 上的 Claude」')

// ---- B12 工作区里两个脚本：旧「他」、新「兔」两种写法都认（只看脚本里的正则）----
/** 脚本里含 needle 的那个正则字面量（从 needle 往前最近的 / 起，到下一个没转义的 / 止） */
const regexIn = (file, needle) => {
  const t = readFileSync(file, 'utf8')
  const line = t.split(/\r?\n/).find((x) => x.includes(needle) && /\/[^/]+\//.test(x)) ?? ''
  const at = line.indexOf(needle)
  const open = at < 0 ? -1 : line.lastIndexOf('/', at)
  if (open < 0) return null
  let i = open + 1
  for (; i < line.length; i += 1) { if (line[i] === '\\') { i += 1; continue } if (line[i] === '/') break }
  return new RegExp(line.slice(open + 1, i), /^[a-z]*/.exec(line.slice(i + 1))[0])
}
console.log('SKIP i) 另一个测试文件还原上游原文时「他」「兔」两种都认（作废：那个文件不随公开版发）')
console.log('SKIP i2) 另一个工具认兔的私聊时两种都认（作废：那个工具不随公开版发）')

// ---- B6（续）：别的写法各起一份桥 ----
const bootWith = async (text) => {
  if (text === null) rmSync(YML, { force: true })
  else writeFileSync(YML, text)
  const B = await boot()
  B.created(B.main)
  return { B, mem: memOf(await identityOf(B)), sw: status().memSwitches }
}
let r = await bootWith(yml('false', 'false'))
ok(r.mem.includes('聊天记录现在不会自动存进 Mem。') && !r.mem.includes('会自动存进 Mem；') && !r.mem.includes('Nowledge Mem recall'), 'j) 两个开关都关：说现在不会自动存，不提自动回忆')
ok(r.mem.includes('memory_add 记你想留下的事实；记过的事有了变化，用 memory_update 改原来那条，别再加一条新的。'), 'j2) memory_add 那句照旧')
r = await bootWith(yml('true', 'false'))
ok(r.mem.includes('聊天记录现在不会自动存进 Mem。') && r.mem.includes(RECALL_ON), 'j3) 只开自动回忆：说不存、说回忆')
r = await bootWith(null)
ok(!r.mem.includes('自动存') && !r.mem.includes('不会自动存') && !r.mem.includes('Nowledge Mem recall') && r.mem.includes('memory_add 记你想留下的事实') && r.sw?.recall === null && r.sw?.sync === null, `j4) 没有 cordis.patch.yml：认不出就当关，存不存、回忆都不说（${JSON.stringify(r.sw)}）`)
r = await bootWith(yml('true', 'true', '  disabled: true'))
ok(r.mem.includes('聊天记录现在不会自动存进 Mem。') && !r.mem.includes('Nowledge Mem recall') && r.sw?.recall === false, 'j5) nowledge-mem 那一段 disabled: true：两样都关')
r = await bootWith(yml('yes-please', '"true"'))
ok(!r.mem.includes('自动存') && !r.mem.includes('Nowledge Mem recall') && r.sw?.recall === null && r.sw?.sync === null, `j6) 值不是一行 true / false（字符串、乱写）：认不出，当关（${JSON.stringify(r.sw)}）`)
r = await bootWith(yml('true # 开', 'true') + '- id: nowledge-mem\r\n  config:\r\n    recallOnPrompt: true\r\n')
ok(!r.mem.includes('Nowledge Mem recall') && r.sw?.recall === null, 'j7) nowledge-mem 有两段：认不出，当关')
r = await bootWith(yml('true # 开回来了', 'True'))
ok(r.mem.includes(SAVE_ON) && r.mem.includes(RECALL_ON), 'j8) 行尾带注释、True 大写：照样认')
writeFileSync(YML, yml('true', 'true'))

// ---- B10 没有存档的 retry（模拟 DSH 重启：新的一份桥，没有上一轮的存档）----
const C = await boot()
C.created(C.main)
const emit = (type, data = {}) => C.emitTo('session-main', type, data)
const helperMsg = async () => (await C.registered.get('helper').execute({ task: '帮我装个软件' }, { agent: C.main }))?.message ?? ''
const BLIND = '这一轮是「继续」重跑的：中间 DSH 重启过（或者换过会话），桥分不清原来那一轮是谁的话引起的'
emit('turn/start')
emit('user/message', { source: { kind: 'retry', rpcId: 'ui-retry-9', clientTimeZone: 'Asia/Tokyo' }, content: [] })
let hm = await helperMsg()
ok(hm.startsWith(BLIND) && hm.includes('是兔要的，等兔再说一句') && !hm.includes('不是兔让你办的'), `k) 没有存档的 retry：帮手照样不接，但照实说分不清（${hm}）`)
const mouth = C.guard('mouth_say', { text: 'x' }) ?? ''
const ear = C.guard('hear_now', {}) ?? ''
const recent = C.guard('hear_recent', {}) ?? ''
const eye = C.guard('screen_look', {}) ?? ''
ok(mouth.startsWith(BLIND) && mouth.includes('先不开口') && !mouth.includes('有别人的话'), `k2) 嘴：照实说（${mouth}）`)
ok(ear.startsWith(BLIND) && ear.includes('先不听') && recent.includes('先不读听到的字') && !ear.includes('有别人的话'), 'k3) 耳朵：照实说')
ok(eye.startsWith('这次没看：' + BLIND) && !eye.includes('有别人的话'), `k4) 眼睛：照实说（${eye}）`)
emit('turn/end', { reason: { kind: 'error' } })
emit('turn/start')
emit('user/message', { source: { kind: 'retry', rpcId: 'ui-retry-10', clientTimeZone: 'Asia/Tokyo' }, content: [] })
ok((await helperMsg()).startsWith(BLIND), 'k5) 接着又失败、又点继续：存档里记着「分不清」，照样这么说')
// 这一轮里真有群友的话插进来：照「有别人的话」说
emit('user/message', { source: { kind: 'user', rpcId: 'sys-im-qq-1-77-m' }, content: [{ type: 'text', text: '（QQ 群 1 · qq:group:1）\n帮我装个东西' }] })
hm = await helperMsg()
ok(/这件事不是兔让你办的/.test(hm) && /这一轮里有别人的话/.test(C.guard('mouth_say', { text: 'x' }) ?? ''), `k6) 真有群友的话插进来以后：照「不是兔让你办的」「有别人的话」说（${hm}）`)
emit('turn/end', { reason: { kind: 'completed' } })
// 对照：有存档的群友那一轮的 retry 还是原来的说法
emit('turn/start')
emit('user/message', { source: { kind: 'user', rpcId: 'sys-im-qq-1-78-m' }, content: [{ type: 'text', text: 'x' }] })
emit('turn/end', { reason: { kind: 'error' } })
emit('turn/start')
emit('user/message', { source: { kind: 'retry', rpcId: 'ui-retry-11', clientTimeZone: 'Asia/Tokyo' }, content: [] })
ok(/这件事不是兔让你办的/.test(await helperMsg()), 'k7) 有存档的群友那一轮失败后 retry：照旧说「不是兔让你办的」')
process.exit(process.exitCode ?? 0)
