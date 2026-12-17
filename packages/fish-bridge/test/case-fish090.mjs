// 第 25 条：dsh-fish 0.9.0 的文字经过桥之后。叫醒文字和身份段用真的 dsh-fish 代码拼，假的只有宿主。
// 用法：node case-fish090.mjs <local-bridge 副本> <临时目录> [<dsh-fish 目录>]   （第三个参数不给就用环境变量 FISH_DIR）
import { need } from './_lib/upstream.mjs'
import { mkdirSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { homedir } from 'node:os'
import { pathToFileURL } from 'node:url'
const [pluginPath, tmp, fishArg] = process.argv.slice(2)
const FISH_PKG = fishArg ?? need('FISH_DIR')
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }
rmSync(tmp, { recursive: true, force: true })
for (const f of ['local-bridge.groups.json', 'local-bridge.status.json', 'local-bridge.router.json', 'local-bridge.helper.json']) rmSync(join(dirname(pluginPath), f), { force: true })
const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish'), FISH = join(FISHROOT, 'home')
mkdirSync(FISH, { recursive: true }); mkdirSync(join(DSH, 'media', 'onebot'), { recursive: true })
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
writeFileSync(join(FISHROOT, 'config.json'), JSON.stringify({ browse: { enabled: true }, memory: { docBudget: 2400 }, chat: { rotateAfter: 0 } }))
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT
globalThis.setInterval = () => 0

const imp = (f) => import(pathToFileURL(join(FISH_PKG, 'lib', f)).href)
const { renderTable } = await imp('dreamtable.js')
const { deskFor } = await imp('desk.js')
const { TOOL_ASK_NOTE } = await imp('proactive.js')
const { FREE_NOTE } = await imp('freewake.js')
const { PROACTIVE_BRIEF: PROACTIVE_RAW, DREAM_BRIEF: DREAM_RAW, LETTER_BRIEF: LETTER_RAW } = await imp('persona.js')
// 第 51 条：1.0 起模板里指兔的地方写 {T}，dsh-fish 出口才按代称填（pronoun.js fillOwner），桥看到的是填好的。照出口的做法填（配置没写代称，缺省「他」）；0.9.9 的原文没有 {T}，不变
const fillT = await imp('pronoun.js').then((p) => (s) => (typeof p.fillOwner === 'function' ? p.fillOwner(s, '他') : s), () => (s) => s)
const [PROACTIVE_BRIEF, DREAM_BRIEF, LETTER_BRIEF] = [PROACTIVE_RAW, DREAM_RAW, LETTER_RAW].map(fillT)

const l = {}
const visible = ['her_recall', 'growth_commit', 'her_dream', 'bili_humanism_read', 'bili_humanism_source', 'bili_humanism_candidates']
const tools = { guard: () => () => {}, restrict: () => () => {}, view: () => ({ visible: new Map(visible.map((n) => [n, {}])), restrictableNames: new Set() }), get: () => undefined, register: () => () => {} }
let llmHook = null
const ctx = {
  tools, get: () => undefined, on: (ev, fn) => { (l[ev] ??= []).push(fn) }, effect: () => {}, logger: { warn: () => {} },
  inject: (_deps, fn) => fn({ on: (ev, f) => { if (ev === 'llm/stream') llmHook = f }, llm: { stream: (o) => ({ forwarded: o }) } }),
}
const mod = await import(pathToFileURL(pluginPath).href + '?t=' + Date.now())
mod.apply(ctx)
await new Promise((r) => setTimeout(r, 40))
const main = { session: { id: 'session-main', header: { cwd: FISH } } }
const assemble = async (sections) => (await l['system-prompt/assemble'][0](null, { agent: main }, async () => ({ sections, contexts: [], variables: {} }))).sections
const byName = (secs, n) => secs.find((s) => s.name === n)?.text ?? ''

// 摆料那一轮：真 renderTable + 真 deskFor + 缺工具那句，和 scheduler.js 同样的拼法
const rows = [1, 2, 3].map((i) => ({ id: 'ev_' + i, text: '合成旧句子' + i, ts: new Date(Date.now() - 864e6).toISOString() }))
const table = renderTable(rows, { gapHours: 22 })
ok(table.includes('距你上次醒来，隔了 22 个小时') && table.includes('你写下的几行字还摊在那儿：'), '0) 真 renderTable 确实有这两句（锚点还在）')
const wakeOf = (...parts) => ['这一次是你自己醒的。', '', ...parts].join('\n')
let wake = byName(await assemble([{ name: 'fish:wake', text: wakeOf(table, '', TOOL_ASK_NOTE, '', FREE_NOTE) }]), 'fish:wake')
ok(!wake.includes('隔了') && !wake.includes('还摊在那儿'), 'a) 摆料轮：隔了几小时去掉，摆料那句换成说明来路的')
ok(wake.includes('合成旧句子1') && wake.includes('ev_1'), 'a2) 她的句子和 id 还在')
ok(wake.includes('QQ 上说过的算不进去'), 'a3) 说清楚它看不到 QQ')
ok(!wake.includes('主人') && !wake.includes('装上') && !wake.includes('手上没有那件工具'), 'a4) 缺工具那句没了')
ok(wake.includes(FREE_NOTE), 'a5) 「这一轮没有待办」还在')
ok(wake.includes('这一轮没人找你，是定时叫的') && !wake.includes('这一次是你自己醒的'), 'a6) 定时叫醒那句的实话替换还在')
ok(wake.includes('摊开的句子是你以前写的') && !wake.includes('的卡片模板写的'), 'a7) 标签说得通摊开的句子')
ok(!/\n{3,}/.test(wake), 'a8) 没有留下一堆空行')

// 普通叫醒：卡片 + 桌子（问句）
const gaps = [{ id: 'ev_9', text: '铁轨到底铺完了没有', count: 2, ts: new Date(Date.now() - 864e5).toISOString(), lastTs: new Date(Date.now() - 864e5).toISOString() }]
const desk = deskFor({ gaps, stale: [], free: false, favorite: '', at: new Date() })
ok(desk.includes('桌上还有一件你反复问起的事') || desk.includes('桌上摊着'), `0b) 真 deskFor 有开头（${desk.split('\n')[0]}）`)
wake = byName(await assemble([{ name: 'fish:wake', text: wakeOf('你现在有一句话想说。', '', desk, '', TOOL_ASK_NOTE) }]), 'fish:wake')
ok(!wake.includes('没合上的事') && wake.includes('铁轨到底铺完了没有'), 'b) 普通叫醒：不说「没合上」，问句还在')
ok(desk.includes('桌上还有一件你反复问起的事') ? wake.includes('桌上还有一件你反复问起的事') : true, 'b2) 0.9.1 这句是实话，桥不再改它')
ok(wake.includes('你现在有一句话想说。'), 'b3) 卡片原文不动')

// 空的不标
wake = byName(await assemble([{ name: 'fish:wake', text: '' }]), 'fish:wake')
ok(wake === '', 'c) 空的 fish:wake 不贴标签')
wake = byName(await assemble([{ name: 'fish:wake', text: '（桌上压着一张便条：x）\n\n这一次是你自己醒的。' }]), 'fish:wake')
ok(wake.includes('最前面那几行便条除外'), 'c2) 便条那句例外还在（0.9.3 的写法）')
// 用这一版 dsh-fish 的真 renderNotes 拼到期便条（0.9.6 起第一行是「（压着N张便条）」）
{
  const { renderNotes } = await imp('note.js')
  const noteText = renderNotes([{ id: 'n1', status: 'open', due: '2026-11-11', text: '给兔回那封信', created: '2026-11-01T00:00:00Z' }], new Date('2026-11-11T03:00:00Z'))
  wake = byName(await assemble([{ name: 'fish:wake', text: noteText + '\n\n你现在有一句话想说。' }]), 'fish:wake')
  ok(noteText !== '' && wake.includes('最前面那几行便条除外'), `c3) 这一版的真便条（${noteText.split('\n')[0]}）后面接得上例外`)
  wake = byName(await assemble([{ name: 'fish:wake', text: '你现在有一句话想说。他说过「（压着一张便条）」。' }]), 'fish:wake')
  ok(!wake.includes('最前面那几行便条除外'), 'c4) 不在行首的不算便条')
}

// 身份段
const identity = ['## 我手上有什么', '正文一', '', DREAM_BRIEF, '', LETTER_BRIEF, '', PROACTIVE_BRIEF, '', '## 后面的段', '正文二'].join('\n')
const out = byName(await assemble([{ name: 'fish:identity', text: identity }]), 'fish:identity')
ok(!out.includes('her_say') && !out.includes('他看得见'), 'd) 身份段：her_say 那段和「他看得见」没了')
ok(out.includes('her_dream') && out.includes('正文一') && out.includes('## 后面的段') && out.includes('正文二'), 'd2) her_dream 和别的段都还在')
ok(out.includes('可以留一句话给兔——兔不在的时候也留着，兔偶尔会看。\n什么时候想起它——有一句话想留给兔，又不想非等兔先开口的时候。') && !out.includes('他回来') && !out.includes('他不在的时候') && !out.includes('留一句话给他'), 'd3) 身份段里 her_leave 那两行（上游原文）整行换成兔、偶尔会看（第 41 条；以前一句里一半「他」一半「兔」）')

// 工具说明走 llm/stream
const talk = Array.from({ length: 24 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', source: { kind: 'user' }, content: [{ type: 'text', text: i === 0 ? '（QQ 群 1 · qq:group:1）你好' : 'x' }] }))
const toolList = [
  { name: 'her_leave', description: '留一句话给那个人。他不在的时候也留着，他回来会看到。', parameters: {} },
  { name: 'send_meme', description: '发一张表情包。情绪字典: happy 开心。气氛对了就主动发。', parameters: {} },
  { name: 'learn_meme', description: '仅当用户明确要求收藏时使用。不要自动收录。', parameters: { type: 'object', properties: { imageUrl: { type: 'string', description: '可选。图片 http(s) URL' }, tag: { type: 'string' } } } },
  { name: 'read', description: '读文件', parameters: {} },
]
const opts = { provider: 'deepseek-account', messages: talk, tools: toolList, toolHistory: { tools: toolList, updates: [{ messageId: 'm1', additions: [toolList[2]] }, { messageId: 'm2', additions: [toolList[3]] }] } }
const res = llmHook(opts, () => ({ passed: true }))
const sent = res?.forwarded
ok(sent !== undefined, 'e) 她的请求换了一份工具说明再发')
const t = (n) => sent.tools.find((x) => x.name === n)
ok(t('her_leave').description === '留一句话给那个人。兔不在的时候也留着，兔偶尔会看。', 'e2) her_leave 的工具说明这次真改了：上游原文里「他不在的时候也留着，他回来会看到」整半句换成兔的')
ok(!t('learn_meme').description.includes('仅当') && !t('learn_meme').description.includes('不要自动') && t('learn_meme').parameters.properties.imageUrl.description.includes('文件名') && t('learn_meme').parameters.properties.tag !== undefined, 'e3) learn_meme 的禁令没了，imageUrl 说得出填文件名')
ok(t('send_meme').description.includes('不发出去') && t('send_meme').description.includes('情绪字典: happy 开心。') && !t('send_meme').description.includes('主动发'), 'e4) send_meme 说清楚只找图')
ok(t('read').description === '读文件' && toolList[0].description.includes('他回来会看到'), 'e5) 别的工具不动，也没改原对象')
ok(sent.toolHistory.tools.find((x) => x.name === 'learn_meme').description.includes('收哪张你定') && sent.toolHistory.updates.length === 0, 'e5b) toolHistory 也换了（addition-only 发出去的是这份）')
const incomingImage = { name: 'read_image', description: 'Read an image.', parameters: { type: 'object', properties: { file_path: { type: 'string' } } } }
const withImage = llmHook({ ...opts, tools: [...toolList, incomingImage], toolHistory: { tools: toolList, updates: [{ messageId: 'm3', additions: [incomingImage] }] } }, () => ({ passed: true })).forwarded
const imageHelp = withImage.tools.find((x) => x.name === 'read_image').description
ok(imageHelp.startsWith(incomingImage.description) && imageHelp.includes('[图片:文件名]') && imageHelp.includes('[表情包:文件名]') && imageHelp.includes('file_path') &&
  withImage.toolHistory.tools.find((x) => x.name === 'read_image').description === imageHelp, 'e5c) read_image 保留原说明，告诉她来图和表情包的文件名填在哪，中途新增也一样')
const notHers = llmHook({ provider: 'x', messages: [{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'hi' }] }], tools: toolList }, () => ({ passed: true }))
ok(notHers?.passed === true, 'e6) 别的会话的请求不动')
const noTools = llmHook({ provider: 'deepseek-account', messages: talk }, () => ({ passed: true }))
ok(noTools?.forwarded === undefined || !('tools' in noTools.forwarded), 'e7) 请求没带工具也不出错')

// her_say 藏起来
const guard = readFileSync(pluginPath, 'utf8')
ok(/'her_say',\n\s*\/\/ 命令行/.test(guard.replace(/\r/g, '')), 'f) her_say 在隐藏名单里')
process.exit()
