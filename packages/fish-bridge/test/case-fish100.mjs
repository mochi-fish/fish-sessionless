// 桥第 51 条：和 dsh-fish 1.0 对上。her_leave 的工具说明、参数说明按代称认；身份段 bili_sub 那一行；fish:tools 末尾那段；
// bili_sub 藏起来；RULES.md 能读不能写；dsh-fish 真的组装钩子（attachAssembleFix）包在外面、或者反过来，桥的改动都还在。
// 用法：FISH_DIR=<dsh-fish 包目录> node case-fish100.mjs <local-bridge 副本> <临时目录>   （只拿副本跑：开头删掉副本旁边的 local-bridge.*.json，跑的时候还往那里写）
//   dsh-fish 只读 import 它的 lib。
//   给 0.9.9 的目录也能跑（回退演练）：1.0 才有的几项（bili_sub 那一行、fish:tools 末尾那段、拆出 fish:beliefs）改查「0.9.9 上没有、桥不动」，其余照查。
// 搭法同 case-im-send-errors：假宿主、假 QQ；dsh-fish 只 import 它 lib 里的纯函数和注册函数（persona、letter、use、pronoun、restrict、identity），
// HOME、DSH_FISH_HOME 都指到临时目录；不出网、不调模型。
import { need } from './_lib/upstream.mjs'
import { mkdirSync, writeFileSync, rmSync, readFileSync, readdirSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
const [pluginPath, tmp] = process.argv.slice(2)
if (!pluginPath || !tmp) throw new Error('usage: node case-fish100.mjs <bridge copy> <tmp dir>')
if (/[\\/]\.dsh[\\/]local-plugins[\\/]/i.test(pluginPath)) throw new Error('只拿副本跑，不碰上线的桥')
const FISH_DIR = need('FISH_DIR')
if (!existsSync(join(FISH_DIR, 'lib', 'persona.js'))) throw new Error('FISH_DIR 里没有 lib/persona.js：' + FISH_DIR)
const FISH_VER = JSON.parse(readFileSync(join(FISH_DIR, 'package.json'), 'utf8')).version
const V1 = Number(/^(\d+)\./.exec(FISH_VER)?.[1] ?? 0) >= 1
const PDIR = dirname(pluginPath)
const clean = () => { for (const f of readdirSync(PDIR)) if (f.startsWith('local-bridge.') && f !== 'local-bridge.mjs') rmSync(join(PDIR, f), { recursive: true, force: true }) }
clean()
process.on('exit', () => { try { clean() } catch { /* 尽力 */ } })
rmSync(tmp, { recursive: true, force: true })
const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish'), FISH = join(FISHROOT, 'home')
const MEDIA = join(DSH, 'media', 'onebot')
mkdirSync(FISH, { recursive: true }); mkdirSync(MEDIA, { recursive: true }); mkdirSync(join(DSH, 'profiles', 'desktop'), { recursive: true })
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
// 她的配置照线上的写法：代称「她」；1.0 的「会变的段挪到最后」照 PLAN 第 4 节写 false
writeFileSync(join(FISHROOT, 'config.json'), JSON.stringify({ owner: { pronoun: '她' }, prompt: { orderVolatileSections: false } }))
writeFileSync(join(FISHROOT, 'events.jsonl'), '')
writeFileSync(join(FISH, '她的身份.md'), '# 身份\n')
writeFileSync(join(MEDIA, 'chat-sessions.json'), JSON.stringify({ 'private:111111111': 'x', 'group:987654321': 'y' }))
// 桌面 profile 里 nowledge-mem 的两个开关（和线上一样：都关着）
writeFileSync(join(DSH, 'profiles', 'desktop', 'cordis.patch.yml'), ['- id: nowledge-mem', '  name: nowledge-mem-deepseek-harness', '  config:', '    recallOnPrompt: false', '    syncOnTurnEnd: false', ''].join('\n'))
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT; process.env.DSH_MEME_HOME = tmp
process.env.HOME = tmp; process.env.USERPROFILE = tmp
globalThis.setInterval = () => 0
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }
const info = (msg) => console.log('  ' + msg)
info(`dsh-fish ${FISH_VER}（${FISH_DIR}）${V1 ? '' : '：不到 1.0，1.0 才有的几项改查「没有、桥不动」'}`)

// ---- 假宿主 ----
const prompts = []
const sc = { prompt: async (req) => { prompts.push(req) } }
const l = {}; const effects = []; const routes = []
const conn = { requestRejection: () => undefined }
const inner = { webServer: { register: (o) => { routes.push(o); return () => {} } }, effect: (fn) => effects.push(fn()), get: (n) => (n === 'connection' ? conn : undefined) }
const streamHooks = []; const sent = []
const run = (options) => { const chain = [...streamHooks]; const next = () => { const h = chain.shift(); return h ? h(options, next) : (sent.push(options), 'stream') }; return next() }
const MEM = ['memory_search', 'memory_add', 'memory_update', 'thread_search'].map((n) => 'mcp__nowledge_mem__' + n)
const BASE_VISIBLE = ['her_recall', 'growth_commit', 'her_leave', 'her_note', 'qq_history', 'search_context', 'decompress', 'compress', 'im_send', 'bili_humanism_read', 'web_fetch', ...MEM]
let visible = new Set(BASE_VISIBLE)
const RESTRICTABLE = new Set([...BASE_VISIBLE, 'bili_look', 'bili_watch', 'bili_speak', 'bili_sub'])
let guardFn = null
const viewOf = () => ({ visible: new Map([...visible].map((n) => [n, {}])), restrictableNames: RESTRICTABLE })
const tools = { guard: (fn) => { guardFn = fn; return () => {} }, restrict: () => () => {}, view: viewOf, get: () => undefined, register: () => () => {} }
const on = (ev, fn, opts) => { const arr = (l[ev] ??= []); if (opts?.prepend) arr.unshift(fn); else arr.push(fn) }
const ctx = {
  tools, get: (n) => (n === 'sessionController' ? sc : undefined), on,
  effect: (fn) => effects.push(fn()), logger: { warn: () => {}, info: () => {} },
  inject: (deps, cb) => {
    if (deps.includes('llm')) cb({ llm: { stream: (o) => run(o) }, on: (ev, fn, opts) => { if (ev === 'llm/stream') { if (opts?.prepend) streamHooks.unshift(fn); else streamHooks.push(fn) } } })
    else if (deps.length === 1 && deps[0] === 'webServer') cb(inner)
  },
}
const { renderFish1 } = await import(new URL('./_lib/render.mjs', import.meta.url).href) // 第 54 条的写法先算成值（_lib/render.mjs）
const src = renderFish1(readFileSync(pluginPath, 'utf8'))
const mod = await import(pathToFileURL(pluginPath).href + '?t=' + Date.now())
mod.apply(ctx)
await sleep(80)
const restricted = []
const registered = new Map()
const main = { session: { id: 'session-main', header: { cwd: FISH } } }
main.ctx = { tools: { ...tools, register: (t) => registered.set(t.name, t), restrict: (o) => { restricted.push(o); return () => {} } }, on }
l['agent/created'].forEach((fn) => fn({ agent: main }))
await sleep(20)
const status = () => { const s = JSON.parse(readFileSync(join(PDIR, 'local-bridge.status.json'), 'utf8')); s.fishFold ??= { dropped: NaN, kept: NaN }; return s }
const runChain = (hooks, args, last) => { const go = (i) => (i < hooks.length ? hooks[i](...args, () => go(i + 1)) : Promise.resolve(last)); return go(0) }
const bridgeAssemble = l['system-prompt/assemble'].slice()
const assembleWith = async (hooks, sections) => (await runChain(hooks, [null, { agent: main }], { sections, contexts: [], tools: [], variables: {} })).sections
const assemble = (sections) => assembleWith(bridgeAssemble, sections)

// ---- dsh-fish（只读 import）----
const imp = (f) => import(pathToFileURL(join(FISH_DIR, 'lib', f)).href)
const persona = await imp('persona.js')
const pron = await imp('pronoun.js')
const fill = (s, p) => (typeof pron.fillOwner === 'function' ? pron.fillOwner(s, p) : typeof pron.pronounize === 'function' ? pron.pronounize(s, p) : s)
const restrictLib = await imp('restrict.js')
const identityLib = await imp('identity.js')
const { registerLetter, LETTER_MAX } = await imp('letter.js')
const { withUseDuringRegistration } = await imp('use.js')

const TRUE_LINES = '你还有一个工具 her_leave，可以留一句话给兔——兔不在的时候也留着，兔偶尔会看。\n什么时候想起它——有一句话想留给兔，又不想非等兔先开口的时候。\n不用审批，也不用为了让兔安心而留。想留就留，不想留就不调。'
const TOOL_DESC = '留一句话给那个人。兔不在的时候也留着，兔偶尔会看。想留就留，不想留就不用调；不用为了回应而留。'
const TOOL_PARAM = `要说给兔听的那一句。写你自己的话，不要写成汇报。${LETTER_MAX} 字以内。`

// ---- 0. 头注释、常量 ----
console.log('SKIP 0) 头注释有第 51 条，写了版本要成对、退回时桥一起退（作废：公开版头注释是重写的，版本要求写在 README）')
console.log('SKIP 0e) 头注释不再说「桥认的那几处都在不会被挪走的小节里」，写的是实话（作废：公开版头注释是重写的）')
ok((src.includes("const FISH_PRONOUNS = ['他', '她', 'TA', '兔']") || src.includes("const FISH_PRONOUNS = () => ['他', '她', 'TA', ...OWNER_LABELS()]")) && /const HIDDEN = Object\.freeze\((?:LB_FEAT\.biliHumanismOnly \? )?\[[^\]]*'bili_sub'/.test(src), '0b) FISH_PRONOUNS 多认「兔」，HIDDEN 里有 bili_sub')
ok(src.split('\n').filter(line => line.includes('dsh-fish/source')).every(line => line.includes("if (channel === 'telegram') ctx.emit")), '0c) QQ 仍不登记来源，保持第 48 条的只数不写。Telegram 的来源另由路由用例核对')
ok(JSON.stringify(status().fishFold) === JSON.stringify({ dropped: 0, kept: 0 }), '0d) 启动就写进 status.fishFold')

// ---- a. her_leave 的工具说明（真的 registerLetter + withUse 注册出来的，三种代称）----
const leaveDefOf = async (p) => {
  const root = join(tmp, 'p-' + (p === 'TA' ? 'TA' : p === '她' ? 'she' : 'he'))
  mkdirSync(root, { recursive: true })
  writeFileSync(join(root, 'config.json'), JSON.stringify({ owner: { pronoun: p } }))
  let def = null
  const fake = { tools: { register: (d) => { def = d; return () => {} } } }
  withUseDuringRegistration(fake, root, () => registerLetter(fake, { root }))
  return def === null ? null : { name: def.name, description: def.description, parameters: JSON.parse(JSON.stringify(def.parameters)) }
}
const sys = Object.freeze({ role: 'system', content: [{ type: 'text', text: 'system prompt' }], source: { kind: 'system-prompt' } })
const filler = Array.from({ length: 22 }, (_v, i) => Object.freeze(i % 2 === 0
  ? { id: `f${i}`, role: 'user', content: [{ type: 'text', text: i === 0 ? '（QQ 私聊 · 兔 · qq:private:111111111）\n早' : '嗯' }], source: { kind: 'user' } }
  : { id: `f${i}`, role: 'assistant', content: [{ type: 'text', text: '早呀' }] }))
const deepFreeze = (o) => { if (o && typeof o === 'object') { Object.values(o).forEach(deepFreeze); Object.freeze(o) } return o }
const send = (toolsList, toolHistory) => {
  sent.length = 0
  const o = deepFreeze({ provider: 'deepseek-account', model: 'deepseek-flash', messages: [sys, ...filler], tools: toolsList, ...(toolHistory ? { toolHistory } : {}), sessionId: 'session-main' })
  run(o)
  return { o, out: sent.at(-1) }
}
for (const p of ['他', '她', 'TA']) {
  const def = await leaveDefOf(p)
  const raw = JSON.stringify(def)
  if (V1) ok(p === '他' ? !raw.includes('{T}') : raw.includes(p + '不在的时候也留着') && raw.includes(`要说给${p}听的那一句。`), `a0-${p}) dsh-fish ${FISH_VER} 注册出来的 her_leave 按代称「${p}」填好了（${def?.description?.slice(9, 31)}…）`)
  else ok(raw.includes('他不在的时候也留着'), `a0-${p}) dsh-fish ${FISH_VER} 的工具说明不换代称（还是「他」）`)
  const { out } = send([def])
  const t = (out?.tools ?? []).find((x) => x.name === 'her_leave')
  ok(t?.description === TOOL_DESC && t?.parameters?.properties?.text?.description === TOOL_PARAM,
    `a1-${p}) 代称「${p}」：请求里 her_leave 的说明和参数说明换成兔那两句，和 dsh-fish 0.9.9 上的写法逐字相同（${t?.description?.slice(9, 25)}… / ${t?.parameters?.properties?.text?.description?.slice(0, 12)}…）`)
  ok(!JSON.stringify(t).includes('回来会看到') && !JSON.stringify(t).includes(`说给${p === '兔' ? 'x' : p}听`), `a2-${p}) 换完以后没有「回来会看到」，也没有「说给${p}听」`)
  // addition-only 路由：toolHistory 里的那份（基线、增量里的都换；第 29 条把增量并进基线）
  const { out: out2 } = send([def], { tools: [def], updates: [{ messageId: 'u1', additions: [{ ...def, deferLoading: true }], removals: [] }] })
  const hist = [...(out2?.toolHistory?.tools ?? []), ...(out2?.toolHistory?.updates ?? []).flatMap((u) => u.additions ?? [])].filter((x) => x.name === 'her_leave')
  ok(hist.length >= 1 && hist.every((x) => x.description === TOOL_DESC && x.parameters?.properties?.text?.description === TOOL_PARAM), `a3-${p}) toolHistory 里的 her_leave 也换了（${hist.length} 份）`)
}
// 已经是兔的那两句：不当成改过（同一个对象，工具表原样往下传）
{
  const fixed = { name: 'her_leave', description: TOOL_DESC, parameters: { type: 'object', properties: { text: { type: 'string', description: TOOL_PARAM } }, required: ['text'] } }
  const list = [fixed]
  const { o, out } = send(list)
  ok(out?.tools === o.tools, 'a4) 说明已经是兔那两句：fishLeaveTool 原样返回，工具表是同一个数组（不多换一遍）')
  // {T} 要是填成兔（「兔不在的时候也留着，兔回来会看到」）：照样换成「偶尔会看」那句
  const cat = { name: 'her_leave', description: '留一句话给那个人。兔不在的时候也留着，兔回来会看到。想留就留，不想留就不用调；不用为了回应而留。', parameters: { type: 'object', properties: { text: { type: 'string', description: TOOL_PARAM } }, required: ['text'] } }
  const t = (send([cat]).out?.tools ?? []).find((x) => x.name === 'her_leave')
  ok(t?.description === TOOL_DESC, 'a5) 代称填成「兔」的那种：说明照样换成「兔偶尔会看」')
  // 认不出的（上游又改了字）：原样
  const odd = { name: 'her_leave', description: '留一句话给那个人。她不在的时候，这句也留着。', parameters: { type: 'object', properties: { text: { type: 'string', description: '要留的那一句。' } }, required: ['text'] } }
  const t2 = (send([odd]).out?.tools ?? []).find((x) => x.name === 'her_leave')
  ok(t2?.description === odd.description && t2?.parameters?.properties?.text?.description === '要留的那一句。', 'a6) 认不出的写法：原样给她')
}

// ---- b. 身份段（真的 persona 原文，按代称填好）----
const identityText = (p) => [
  '## 你是谁', '你是大肥鱼。', '',
  '## 我手上有什么',
  fill(persona.toolBrief(['web_fetch']), p), '',
  fill(persona.LETTER_BRIEF, p), '',
  fill(persona.RECALL_BRIEF, p), '',
  fill(persona.PROACTIVE_BRIEF ?? '', p), '',
  '## 这个房间', '这里是你的家。',
].join('\n')
const identityOf = async (p) => (await assemble([{ name: 'fish:identity', text: identityText(p) }])).find((s) => s.name === 'fish:identity').text
const outs = {}
for (const p of ['他', '她', 'TA']) {
  const t = await identityOf(p)
  outs[p] = t
  ok(t.includes(TRUE_LINES), `b1-${p}) 代称「${p}」：her_leave 那三行整行换成兔的说法`)
  ok(!t.includes('回来会看到') && !t.includes('为了让' + p + '安心'), `b2-${p}) 没有「回来会看到」「为了让${p}安心」`)
  ok(!t.includes('还有一个 bili_sub') && !t.includes('另有一个 bili_watch') && !t.includes('bili_watch 这种'), `b3-${p}) 她看不到的 bili_sub、bili_watch 都不提（bili_sub 那一行${V1 ? '去掉了' : '0.9.9 上本来就没有'}）`)
  ok(t.includes('另外，兔还放行了这几样：web_fetch、bili_humanism_read。它们也在你手边。') && !/另外，(?:他|她|TA)还放行/.test(t), `b4-${p}) 放行那句换成兔放行的、她看得见的`)
  ok(t.includes('还有一本叫 Nowledge Mem') && t.includes('search_context 找'), `b5-${p}) Mem 那段照旧接上，指了 search_context`)
}
// 桥动过的那几块（her_leave 三行、放行那句、Mem 那段）三种代称下逐字一样；别处上游填的代称（「…她往后添了新东西」这类）桥不改，不比
const leavePart = (t) => t.slice(t.indexOf('你还有一个工具 her_leave'), t.indexOf('想留就留，不想留就不调。') + '想留就留，不想留就不调。'.length)
const memPart = (t) => { const ls = t.slice(t.indexOf('另外，兔还放行')).split('\n'); const out = ls.slice(0, 2); for (const x of ls.slice(2)) { if (!x.startsWith('- ')) break; out.push(x) } return out.join('\n') }
const parts = (t) => leavePart(t) + '\n|\n' + memPart(t)
ok(parts(outs['他']) === parts(outs['她']) && parts(outs['她']) === parts(outs['TA']) && parts(outs['她']).includes('还有一本叫 Nowledge Mem'), 'b6) 桥动过的那几块（her_leave 三行、放行那句、Mem 那段）三种代称下逐字一样')
if (V1) {
  visible = new Set([...BASE_VISIBLE, 'bili_sub'])
  const t = await identityOf('她')
  ok(t.includes('还有一个 bili_sub：'), 'b7) 哪天把 bili_sub 给她（看得见）：那一行留着')
  visible = new Set(BASE_VISIBLE)
} else {
  ok(fill(persona.RECALL_BRIEF, '她').includes('（her_note、bili_watch 这种）') && !outs['她'].includes('bili_watch 这种') && outs['她'].includes('（her_note 这种）'), 'b7) 0.9.9：her_recall 说明里的 bili_watch 照旧换掉（FISH_RECALL_WATCH 留着就是为这个）')
}

// ---- c. fish:tools 末尾 dsh-fish 那段「旧话被压成摘要了去哪儿翻」 ----
const foldOf = (names) => (typeof restrictLib.foldedRecallNote === 'function' ? restrictLib.foldedRecallNote({ ctx: { tools: { view: () => ({ visible: new Map(names.map((n) => [n, {}])), restrictableNames: new Set(names) }) } } }) : '')
const SURFACE = '现在手边能碰到的是这些：growth_commit、her_recall。\n有人问我手上有什么，我按当时有的说；以后变多了，就按变多了的说。'
const toolsSec = async (text) => (await assemble([{ name: 'fish:identity', text: identityText('她') }, { name: 'fish:tools', text }])).find((s) => s.name === 'fish:tools')?.text
if (V1) {
  const full = foldOf([...visible])
  const noRestore = foldOf([...visible].filter((n) => n !== 'decompress'))
  ok(full.startsWith('很久以前的对话太长') && full.includes('decompress') && !noRestore.includes('decompress'), 'c0) 真的 foldedRecallNote：看得见 decompress 时四行，看不见时三行')
  let st0 = status().fishFold
  ok(await toolsSec([SURFACE, full].join('\n\n')) === SURFACE, 'c1) Mem 那段写了 search_context：fish:tools 末尾上游那段整段去掉，工具面那段一字不动')
  ok(await toolsSec([SURFACE, noRestore].join('\n\n')) === SURFACE, 'c2) 看不见 decompress 的三行那种：一样去掉')
  ok(await toolsSec(full) === '', 'c3) fish:tools 只有这一段（收窄关着、工具面是空的）：去掉以后是空串')
  let st1 = status().fishFold
  ok(st1.dropped - st0.dropped === 3 && st1.kept === st0.kept, `c4) status.fishFold.dropped +3（${st0.dropped} → ${st1.dropped}）`)
  const tweaked = full.replace('换个说法再试', '换个词再试')
  ok(await toolsSec([SURFACE, tweaked].join('\n\n')) === [SURFACE, tweaked].join('\n\n'), 'c5) 上游改了一个字：认不出，原样留着')
  visible = new Set(BASE_VISIBLE.filter((n) => !n.startsWith('mcp__nowledge_mem__')))
  st0 = status().fishFold
  ok(await toolsSec([SURFACE, full].join('\n\n')) === [SURFACE, full].join('\n\n'), 'c6) Mem 没连上（Mem 那段整段没写、没指 search_context）：上游那段留着，她照样知道去哪儿翻')
  st1 = status().fishFold
  ok(st1.kept - st0.kept === 1 && st1.dropped === st0.dropped, `c7) status.fishFold.kept +1（${st0.kept} → ${st1.kept}）`)
  visible = new Set(BASE_VISIBLE)
  ok(await toolsSec([SURFACE, full, '后面还有一段'].join('\n\n')) === [SURFACE, full, '后面还有一段'].join('\n\n'), 'c8) 那段不在段尾（后面还接着别的）：不动')
} else {
  ok(typeof restrictLib.foldedRecallNote !== 'function' && await toolsSec(SURFACE) === SURFACE, 'c0) 0.9.9 没有那一段：fish:tools 原样')
}

// ---- d. dsh-fish 真的组装钩子（identity.js attachAssembleFix）和桥一起跑 ----
// 宿主的段：harness:identity、persona-prefix（桥和 dsh-fish 都会摘）、她的身份段（带 1.0 会挪走的「## 你自己说过的话」「## 我做过的事」）、fish:tools、叫醒段（空）
// 身份段照 selfdoc.js renderSelfDoc 的真先后摆：「## 我手上有什么」→ toolBrief → 履历（## 我做过的事）→ 空两行 →
// RECALL_BRIEF → LETTER_BRIEF（her_leave 那三行在履历后面，1.0.2 会跟着履历一起被剪进 fish:beliefs）。要是把 LETTER_BRIEF 摆在履历前面，
// e 组（钩子先后反过来）就测不出 fish:beliefs 里漏换
const herIdentity = (p) => [
  '## 你是谁', '你是大肥鱼。', '',
  '## 你自己说过的话（这些是你的，不是别人塞给你的）', '- 合成的一句。（ev_1）', '',
  '## 我手上有什么',
  fill(persona.toolBrief(['web_fetch']), p),
  '## 我做过的事', '- 合成的一件事。', '',
  '',
  fill(persona.RECALL_BRIEF, p), '',
  fill(persona.LETTER_BRIEF, p), '',
  '## 这个房间', '这里是你的家。',
].join('\n')
const hostSections = () => [
  { name: 'harness:identity', text: 'You are an AI agent powered by DeepSeek Harness. 合成。' },
  { name: 'deployment:persona-prefix', text: 'You are a coding agent. 合成。' },
  { name: 'fish:identity', text: herIdentity('她') },
  { name: 'fish:tools', text: [SURFACE, foldOf([...visible])].filter(Boolean).join('\n\n') },
  { name: 'fish:wake', text: '' },
]
const fishHooks = []
const fishAgent = { session: { id: 'session-main', header: { cwd: FISH, id: 'session-main' } }, ctx: { tools: { view: viewOf }, on: (ev, fn, opts) => { if (ev === 'system-prompt/assemble') { if (opts?.prepend) fishHooks.unshift(fn); else fishHooks.push(fn) } } } }
const off = identityLib.attachAssembleFix(fishAgent, { log: () => {}, root: FISHROOT, herDir: FISH })
ok(fishHooks.length === 1, `d0) dsh-fish ${FISH_VER} 的组装钩子挂上了（prepend）`)
const check = (secs, tag) => {
  const names = secs.map((s) => s.name)
  const idt = secs.find((s) => s.name === 'fish:identity')?.text ?? ''
  const beliefs = secs.find((s) => s.name === 'fish:beliefs')?.text ?? ''
  const both = idt + '\n' + beliefs
  info(`${tag}: her_leave 那几行在 ${idt.includes(TRUE_LINES) ? 'fish:identity' : beliefs.includes(TRUE_LINES) ? 'fish:beliefs（换过）' : beliefs.includes('回来会看到') ? 'fish:beliefs（没换）' : '?'}`)
  ok(!secs.some((x) => String(x.text ?? '').includes('回来会看到')), `${tag}0) 哪一段里都不剩「…回来会看到」（真的身份段先后：her_leave 那几行在履历后面）`)
  if (V1) ok(beliefs.includes(TRUE_LINES) && !idt.includes('你还有一个工具 her_leave'), `${tag}0b) 1.0.2：her_leave 那三行跟着履历进了 fish:beliefs，换成了兔的说法`)
  ok(both.includes(TRUE_LINES) && !both.includes('回来会看到') && !idt.includes('另有一个 bili_watch') && !idt.includes('还有一个 bili_sub'), `${tag}1) 桥改过的 her_leave 三行、去掉的 bili_watch / bili_sub 那两行，在最后交出去的身份段（连 fish:beliefs）里`)
  ok(idt.includes('还有一本叫 Nowledge Mem') && !beliefs.includes('Nowledge Mem') && idt.includes('另外，兔还放行了这几样：'), `${tag}2) Mem 那段、放行那句留在 fish:identity（不跟着会变的段挪走）`)
  // 拆出 fish:beliefs 是 0.8.9 就有的（四段）；1.0 起「## 我做过的事」也挪过去
  if (V1) ok(beliefs.includes('## 你自己说过的话') && beliefs.includes('## 我做过的事') && !idt.includes('## 你自己说过的话') && !idt.includes('## 我做过的事'), `${tag}3) 1.0 照样把会变的段（连「我做过的事」）拆到 fish:beliefs（${names.join(' ')}）`)
  else ok(beliefs.includes('## 你自己说过的话') && idt.includes('## 我做过的事'), `${tag}3) 0.9.9 也拆 fish:beliefs，只是「我做过的事」还留在身份段（${names.join(' ')}）`)
  ok(!names.includes('harness:identity') && !names.includes('deployment:persona-prefix') && ['local-bridge:im', 'local-bridge:life'].every((n) => names.includes(n)), `${tag}4) 宿主那两段摘掉了，桥自己的段（local-bridge:im、life）都在、没被当成别的工具说明摘掉`)
  const tl = secs.find((s) => s.name === 'fish:tools')?.text
  ok(tl === SURFACE, `${tag}5) fish:tools 末尾上游那段${V1 ? '去掉了' : '本来就没有'}，工具面那段原样`)
}
{
  const b0 = status().fishBeliefs?.fixed
  check(await assembleWith([...fishHooks, ...bridgeAssemble], hostSections()), 'd')
  const b1 = status().fishBeliefs?.fixed
  ok(b1 === b0, `d6) 真宿主的先后（dsh-fish 在外层）：桥看到的是没拆的整份，fish:beliefs 那一步不动（status.fishBeliefs.fixed ${b0} → ${b1}）`)
  check(await assembleWith([...bridgeAssemble, ...fishHooks], hostSections()), 'e')
  const b2 = status().fishBeliefs?.fixed
  ok(V1 ? b2 === b1 + 1 : b2 === b1, `e6) 先后反过来：${V1 ? '1.0.2 拆出来的 fish:beliefs 里 her_leave 那几行由 fishBeliefsFix 换（+1）' : '0.9.9 的 fish:beliefs 里没有 her_leave，不动'}（${b1} → ${b2}）`)
}
if (typeof off === 'function') off()

// ---- f. bili_sub 藏起来 ----
const hidden = restricted.flatMap((r) => r?.deny ?? [])
ok(['bili_look', 'bili_watch', 'bili_speak', 'bili_sub'].every((n) => hidden.includes(n)), `f1) 她那条会话把 bili_sub 和另外三样一起 deny 掉（${hidden.filter((n) => n.startsWith('bili_')).join('、')}）`)
const HIDDEN_REASON = '该工具已停用：B 站相关功能请改用 bili_humanism_* 或 bili-scroll 的 bili_* 工具。'
ok(guardFn({ name: 'bili_sub', arguments: { bvid: 'BV1xx411c7mD' }, agent: main }) === HIDDEN_REASON, 'f2) 真伸手调 bili_sub：守卫拦下，理由和 bili_look 那几样一样')
ok(guardFn({ name: 'bili_subtitle', arguments: {}, agent: { session: { id: 'x', header: { cwd: tmp } } } }) === undefined, 'f3) 别的会话里 bili-scroll 的 bili_subtitle 不受影响（名字只是前缀像）')

// ---- g. RULES.md 能读不能写 ----
const RULES_REASON = '这个文件你能读，不能写：它是 dsh-fish 照你立的规矩抄的一份，改它不生效。'
const g = (name, args) => guardFn({ name, arguments: args, agent: main })
ok(g('write', { file_path: join(FISH, 'RULES.md'), content: 'x' }) === RULES_REASON && g('edit', { file_path: join(FISH, 'RULES.md'), old_string: 'a', new_string: 'b' }) === RULES_REASON, 'g1) write / edit 她 home 里的 RULES.md：不开，理由照实说')
ok(g('write', { file_path: 'RULES.md', content: 'x' }) === RULES_REASON && (process.platform !== 'win32' || (g('write', { file_path: join(FISH, 'rules.md'), content: 'x' }) === RULES_REASON && g('write', { file_path: join(FISH, 'RULES.md::$DATA'), content: 'x' }) === RULES_REASON)),
  'g2) 相对路径、大小写不同、带 ::$DATA 流名的：一样不开（后两样只在 Windows 上：Linux 上大小写不同、带 ::$DATA 的是别的文件）')
ok(g('read', { file_path: join(FISH, 'RULES.md') }) === undefined && g('grep', { pattern: '规矩', path: join(FISH, 'RULES.md') }) === undefined, 'g3) read / grep 照常')
ok(String(g('apply_patch', { input: ['*** Begin Patch', '*** Update File: RULES.md', '@@', '-a', '+b', '*** End Patch'].join('\n') }) ?? '').includes(RULES_REASON), 'g4) apply_patch 改 RULES.md：一样不开')
ok(g('write', { file_path: join(FISH, 'notes', 'RULES.md'), content: 'x' }) === undefined && g('write', { file_path: join(FISH, '我的规矩.md'), content: 'x' }) === undefined, 'g5) 别处同名的、她自己的文件：照常能写')
ok(g('write', { file_path: join(FISH, '她的身份.md'), content: 'x' }) === '这个文件你能读，不能写：它是 dsh-fish 写的。', 'g6) 身份副本那道门照旧')

// ---- 另三处：便条那一行、「你刚醒。」、fish:catalog ----
const noteLib = await imp('note.js')
const wakeSec = async (text) => (await assemble([{ name: 'fish:identity', text: identityText('她') }, { name: 'fish:wake', text }])).find((s) => s.name === 'fish:wake')?.text ?? ''
const NOTE_LABEL = '最前面那几行便条除外，那是你自己用 her_note 记的。'
const WAKE_TIME = '现在是 10:05，这一次是你自己醒的。'
const CARD = '（一张合成的卡）'
// h. 便条：1.0 起没写日子的便条轮着提，第一行是「（便条里有一张没写日子的）」。只有这一张时也补那句「最前面那几行便条除外」
{
  const mk = (over) => noteLib.normalizeNote({ text: '合成的一件事', created: '2026-11-01T03:00:00.000Z', ...over })
  const now = new Date(2026, 10, 16, 10, 5, 0)
  const nudgeOnly = noteLib.renderNotes([mk({})], now)
  const dueOnly = noteLib.renderNotes([mk({ due: '2026-11-15' })], now)
  if (V1) {
    ok(nudgeOnly.startsWith('（便条里有一张没写日子的）') && dueOnly.startsWith('（压着'), `h0) dsh-fish ${FISH_VER} 真的 renderNotes：没日子的一张满七天摆出「（便条里有一张没写日子的）」，到期的是「（压着…）」`)
    const w1 = await wakeSec([nudgeOnly, WAKE_TIME, CARD].join('\n'))
    ok(w1.endsWith(NOTE_LABEL) && w1.includes('（便条里有一张没写日子的）'), 'h1) 只有轮着提的那一张：卡片说明后面照样补「最前面那几行便条除外」')
    const w2 = await wakeSec([dueOnly, '', nudgeOnly, WAKE_TIME, CARD].join('\n'))
    ok(w2.split(NOTE_LABEL).length === 2, 'h2) 到期的和轮着提的都在：那句只补一次')
  } else ok(nudgeOnly === '' && dueOnly.startsWith('（压着'), 'h0) 0.9.9 没有轮着提那一段，到期的照旧是「（压着…）」')
  const w3 = await wakeSec([WAKE_TIME, CARD, '你记着：便条里有一张没写日子的事'].join('\n'))
  ok(!w3.includes(NOTE_LABEL), 'h3) 不在行首、不带括号的（卡片或她原话里碰巧有这几个字）：不算便条，不补')
  const w4 = await wakeSec([dueOnly, WAKE_TIME, CARD].join('\n'))
  ok(w4.endsWith(NOTE_LABEL), 'h4) 只有到期的：照旧补（第 25 条以来的样子）')
}
// i. 「你刚醒。」：桥按自己记的她最后一轮（router.json 的 lastTurnAt）和最后一条送进来的话判，4 小时内有就去掉
{
  const ev = (type) => l['session/event'].forEach((fn) => fn({ id: 'session-main' }, { type, data: {} }))
  const FRESH = '你刚醒。'
  const wakeText = [WAKE_TIME, FRESH, CARD].join('\n')
  const fresh = () => status().wakeFresh ?? { kept: NaN, dropped: NaN }
  const realNow = Date.now
  try {
    const f0 = fresh()
    const r0 = existsSync(join(PDIR, 'local-bridge.router.json')) ? JSON.parse(readFileSync(join(PDIR, 'local-bridge.router.json'), 'utf8')) : {}
    const t0 = await wakeSec(wakeText)
    const f1 = fresh()
    ok(r0.lastTurnAt == null && Object.keys(r0.lastInbound ?? {}).length === 0 && t0.includes('\n' + FRESH + '\n') && f1.kept === f0.kept + 1 && f1.dropped === f0.dropped,
      `i1) 桥什么都还没记下（刚换上、她还没跑过一轮、没有送进来的话）：「你刚醒。」留着，记 kept（${f0.kept} → ${f1.kept}）`)
    ev('turn/start'); ev('turn/end')
    await sleep(5) // 判的是「这一刻以前」的（严格早于），同一毫秒里组装会算成还没有
    const r1 = JSON.parse(readFileSync(join(PDIR, 'local-bridge.router.json'), 'utf8'))
    ok(Number.isFinite(r1.lastTurnAt) && realNow() - r1.lastTurnAt < 60_000, 'i2) 主会话一轮做完：lastTurnAt 存进了 router.json（重启以后还在）')
    const t1 = await wakeSec(wakeText)
    const f2 = fresh()
    ok(!t1.includes(FRESH) && t1.includes(WAKE_TIME.replace('这一次是你自己醒的', '这一轮没人找你，是定时叫的') + '\n' + CARD) && f2.dropped === f1.dropped + 1,
      `i3) 她刚做完一轮（QQ 上、谁找她都算）就被叫醒：「你刚醒。」这一行去掉，前后两行直接接上，记 dropped（${f1.dropped} → ${f2.dropped}）`)
    // 这一轮已经开始（叫醒那一轮的第二步、第三步）：只看这一轮开始以前的，判得一样
    ev('turn/start')
    const t2 = await wakeSec(wakeText)
    ok(!t2.includes(FRESH), 'i4) 叫醒那一轮已经开始、组装第二遍：还是去掉（同一轮里每一步判得一样）')
    ev('turn/end')
    // 5 小时以后：上一轮离这次超过 4 小时，dsh-fish 说的是真的，留着
    Date.now = () => realNow() + 5 * 3600_000
    const t3 = await wakeSec(wakeText)
    const f3 = fresh()
    ok(t3.includes(FRESH) && f3.kept === f2.kept + 1, `i5) 离她上一轮已经五个小时：「你刚醒。」留着，记 kept（${f2.kept} → ${f3.kept}）`)
    // 叫醒那一轮在 5 小时后开始；开始以后又有一条话插进来（时刻比这一轮开始还晚）：不算，判得和这一轮开始那一刻一样
    ev('turn/start')
    const t4 = await wakeSec(wakeText)
    ok(t4.includes(FRESH), 'i6) 这一轮开始时离上一轮五个小时：留着')
    ev('turn/end')
    const t5 = await wakeSec([WAKE_TIME, '你刚醒，屏幕上有人在说话', CARD].join('\n'))
    ok(t5.includes('你刚醒，屏幕上有人在说话'), 'i7) 不是整行「你刚醒。」的（别的标题、她的原话）：不动')
  } finally { Date.now = realNow }
}
// j. fish:catalog：她看得见 qq_history 时，「翻不到就说想不起来」前面先指 qq_history
{
  const selfdoc = await imp('selfdoc.js')
  const TAIL = '想不起哪件事，用 her_recall 翻；翻不到就说想不起来，别猜。'
  const TAIL_TRUE = '想不起哪件事，用 her_recall 翻；QQ 上谁说过什么不在这个本子上，用 qq_history 回 QQ 那头翻；都翻不到就说想不起来，别猜。'
  const catOf = async (text) => (await assemble([{ name: 'fish:identity', text: identityText('她') }, { name: 'fish:catalog', text }])).find((s) => s.name === 'fish:catalog')?.text
  if (typeof selfdoc.catalogOf === 'function') {
    const real = selfdoc.catalogOf({ notes: [{ id: 'n1' }], diaryCount: 3 })
    ok(real.endsWith(TAIL), `j0) dsh-fish ${FISH_VER} 真的 catalogOf 那一句以「${TAIL.slice(0, 12)}…」结尾`)
    const c0 = status().fishCatalog
    const got = await catOf(real)
    const c1 = status().fishCatalog
    ok(got === real.replace(TAIL, TAIL_TRUE) && !/他/.test(got) && c1.fixed === c0.fixed + 1, `j1) 看得见 qq_history：后半句先指 qq_history 再说想不起来，前半句原样（status.fishCatalog.fixed ${c0.fixed} → ${c1.fixed}）`)
    visible = new Set(BASE_VISIBLE.filter((n) => n !== 'qq_history'))
    const got2 = await catOf(real)
    const c2 = status().fishCatalog
    ok(got2 === real && c2.kept === c1.kept + 1, `j2) 看不见 qq_history：原样留着，记 kept（${c1.kept} → ${c2.kept}）`)
    visible = new Set(BASE_VISIBLE)
    const odd = real.replace('别猜。', '别瞎猜。')
    ok(await catOf(odd) === odd, 'j3) 上游改了一个字：认不出，原样')
    const withAppt = selfdoc.catalogOf({ notes: [{ id: 'n1' }], appointments: [{ id: 'a1' }], diaryCount: 1 })
    ok((await catOf(withAppt)).endsWith(TAIL_TRUE), 'j4) 带「和…的约定」那种写法：后半句一样换')
  } else ok(await catOf('x') === 'x', 'j0) 0.9.9 没有 fish:catalog 这一段（桥不认它的时候原样）')
}

for (const dispose of effects) if (typeof dispose === 'function') dispose()
process.exit(process.exitCode ?? 0)
