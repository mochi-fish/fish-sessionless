// 桥第 66 条：dsh-fish 1.1.3 起「这一次的处境」走 context fish:wake-now（fish:wake 段只剩一句不变的说明）；
// 第 48 条认 dsh-fish 1.1.5 起 her_recall 的来路标记、截断说明、来源计数；真写 heard 时带 who。
// 用法：FISH_DIR=<dsh-fish 包目录> node case-wake-now.mjs <桥副本> <临时目录>（平常经 test-bridge-suite.mjs 跑，主人叫「兔」那份假身份）
// 处境和 her_recall 的字都按 1.1.6 的拼法合成，所以钉的 dsh-fish 是哪一版都能跑；dsh-fish 是 1.1.5 或更新时，另拿它真的
// renderRecall / browseDigestLine / renderNotes 和 identity.js 的常量再核一组（老版本打 SKIP）。
// 宿主那一段（SystemPrompt.refreshContext、renderContextSections）照 DeepSeek Harness 0.2.3-alpha.2 的 packages/system-prompt 抄了最小的一份，
// 只为了查「桥换了名的那一条，宿主发请求前按名字重取 context 时不会被盖回去」。只用合成数据，不出网。
import { need } from './_lib/upstream.mjs'
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
const [pluginPath, tmp] = process.argv.slice(2)
if (!pluginPath || !tmp) throw new Error('usage: node case-wake-now.mjs <bridge copy> <tmp dir>')
const FISH_SRC = need('FISH_DIR')
const PDIR = dirname(pluginPath)
const clean = () => { for (const f of readdirSync(PDIR)) if (f.startsWith('local-bridge.') && !f.endsWith('.mjs')) rmSync(join(PDIR, f), { recursive: true, force: true }) }
clean()
process.on('exit', () => { try { clean() } catch { /* 尽力 */ } })
rmSync(tmp, { recursive: true, force: true })
const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish'), FISH = join(FISHROOT, 'home')
mkdirSync(FISH, { recursive: true }); mkdirSync(join(DSH, 'media', 'onebot'), { recursive: true })
const fishPkg = join(DSH, 'profiles', 'desktop', 'node_modules', 'dsh-fish')
cpSync(join(FISH_SRC, 'lib'), join(fishPkg, 'lib'), { recursive: true })
cpSync(join(FISH_SRC, 'package.json'), join(fishPkg, 'package.json'))
const FISH_VER = JSON.parse(readFileSync(join(fishPkg, 'package.json'), 'utf8')).version
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
writeFileSync(join(FISHROOT, 'config.json'), JSON.stringify({ owner: { pronoun: '她' } }))
writeFileSync(join(FISHROOT, 'events.jsonl'), '')
writeFileSync(join(DSH, 'media', 'onebot', 'chat-sessions.json'), '{}')
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT; process.env.DSH_MEME_HOME = tmp
const realTimeout = globalThis.setTimeout
globalThis.setInterval = () => 0
const sleep = (ms) => new Promise((r) => realTimeout(r, ms))
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }
const skip = (msg) => console.log('SKIP ' + msg)
const J = JSON.stringify
const OWNER = '兔' // 套件那份假身份里主人的叫法
const FL = (f) => pathToFileURL(join(fishPkg, 'lib', f)).href
const cmpVer = (v, w) => { const a = String(v).split(/[.-]/).slice(0, 3).map(Number); const b = w.split('.').map(Number); for (let i = 0; i < 3; i++) if ((a[i] || 0) !== b[i]) return (a[i] || 0) - b[i]; return 0 }
const NEW_FISH = cmpVer(FISH_VER, '1.1.5') >= 0

// ---- 假宿主 ----
const l = {}; const effects = []
let visible = ['her_recall', 'her_note', 'bili_humanism_read', 'bili_search', 'web_fetch']
const viewOf = () => ({ visible: new Map(visible.map((n) => [n, {}])), restrictableNames: new Set(visible) })
const tools = { guard: () => () => {}, restrict: () => () => {}, view: viewOf, get: () => undefined, register: () => () => {} }
const on = (ev, fn, opts) => { const arr = (l[ev] ??= []); if (opts?.prepend) arr.unshift(fn); else arr.push(fn) }
const ctx = { tools, on, get: () => undefined, effect: (fn) => effects.push(fn()), inject: () => {}, logger: { warn: () => {}, info: () => {} } }
const mod = await import(pathToFileURL(pluginPath).href + '?t=' + Date.now())
mod.apply(ctx)
await sleep(150)
const main = { session: { id: 'session-main', header: { cwd: FISH } } }
main.ctx = { tools, on }
for (const fn of l['agent/created'] ?? []) fn({ agent: main })
await sleep(50)
const status = () => JSON.parse(readFileSync(join(PDIR, 'local-bridge.status.json'), 'utf8'))
const runChain = (hooks, args, last) => { const go = (i) => (i < hooks.length ? hooks[i](...args, () => go(i + 1)) : Promise.resolve(last)); return go(0) }
const assemble = (sections, contexts) => runChain(l['system-prompt/assemble'].slice(), [null, { agent: main }], { sections, contexts, tools: [], variables: {} })
const postExec = (exec, result) => { const hs = (l['tools/post-execute'] ?? []).slice(); const go = (i) => (i < hs.length ? hs[i](exec, result, () => go(i + 1)) : Promise.resolve({ kind: 'accept' })); return go(0) }
const delta = (a, b, k) => Object.fromEntries(Object.keys(b[k] ?? {}).map((x) => [x, (b[k][x] ?? 0) - (a[k]?.[x] ?? 0)]))

// ---- 合成的处境（照 dsh-fish 1.1.6：context 的字 = WAKE_TURN_NOTE + 空行 + 各行；fish:wake 段只剩 WAKE_HINT）----
const HINT = '有时候对话里会出现一条空白或极短的提示，或者一句括号里的旁白。那都不是谁在跟你说话，是叫醒你的信号。'
const TURN_NOTE = '（合成的：叫醒那一轮的处境开头那句）'
const OLD_TAIL = '想看哪条，用 bili_look 打开它；想知道画面是什么样，用 bili_watch 看一眼。'
const digest = (head) => `${head} 2 条（合成的说明）：《假标题1》、《假标题2》（还有 3 条更早的，没摆出来）。${OLD_TAIL}`
const DG_BG = digest('最近后台自动刷到了')
const DG_MINE = digest('最近你自己又翻到了')
const DG_MIX = digest('最近攒下了')
const NOTES = '（压着1张便条）\n- 合成的一件事'
const content = (dg) => [NOTES, '现在是 12 月 2 日上午 10 点。', '这一次是你自己醒的。', '距你上次醒来，隔了 5 个小时。', dg, '你写下的几行字还摊在那儿：\n- 一句旧话'].join('\n')
const ctxOf = (c) => `${TURN_NOTE}\n\n${c}`
const IDENT = { name: 'fish:identity', order: 100, text: '# 身份' }
const HINT_SEC = () => ({ name: 'fish:wake', order: 9250, interpolate: false, text: HINT })
const ctxList = (text) => [{ name: 'working-directory:current', text: 'cwd: x' }, { name: 'fish:wake-now', interpolate: false, text }, { name: 'fish:cue', interpolate: false, text: '' }]
const bridgeConst = (name) => new RegExp(`const ${name} = '([^'\\n]*)'`).exec(readFileSync(pluginPath, 'utf8'))?.[1]

// ---- 0. 常量和 status ----
ok(bridgeConst('FISH_WAKE_HINT') === HINT && bridgeConst('FISH_WAKE_NOW_CONTEXT') === 'fish:wake-now', '00) 桥认的那句说明和 context 名')
ok(J(status().wakeCtx) === J({ ctx: 0, section: 0, hint: 0, dropped: 0 }) && status().heardBridge?.recallTally === 0, `01) 启动就写进 status.wakeCtx、heardBridge.recallTally（${J(status().wakeCtx)}）`)

// ---- a. 走 context：换成 local-bridge:wake-now；改法、计数和 fish:wake 段那条路一样 ----
{
  const s0 = status()
  const out = await assemble([IDENT, HINT_SEC()], ctxList(ctxOf(content(DG_BG))))
  const s1 = status()
  const wake = out.sections.find((s) => s.name === 'fish:wake')
  const own = out.contexts.find((c) => c.name === 'local-bridge:wake-now')
  ok(J(out.contexts.map((c) => c.name)) === J(['working-directory:current', 'local-bridge:wake-now', 'fish:cue']), `a1) fish:wake-now 换成 local-bridge:wake-now、在原来的位置，别的 context 原样（${out.contexts.map((c) => c.name).join('、')}）`)
  ok(wake?.text === HINT && wake.interpolate === false && wake.order === 9250, 'a2) fish:wake 段原样：还是那句不变的说明')
  ok(own?.interpolate === false && own.text.startsWith(TURN_NOTE + '\n\n'), 'a3) 换上的那一条 interpolate:false，开头还是 dsh-fish 那句')
  ok(own.text.includes('这一轮没人找你，是定时叫的') && !own.text.includes('这一次是你自己醒的') && !own.text.includes('距你上次醒来') && own.text.includes('你写下的几行字，dsh-fish 挑出来摊在这儿'), 'a4) 叫醒那几句照旧改')
  ok(own.text.includes('最近后台自动刷到了 2 条') && !own.text.includes('bili_look') && own.text.includes('bili_humanism_read') && own.text.includes('（还有 3 条是一周以前的，这里不列）'), 'a5) B 站那一行：开头照上游，最后那句按看得见的工具换，「没摆出来」换成实话')
  const dc = delta(s0, s1, 'wakeCtx')
  ok(dc.ctx === 1 && dc.hint === 1 && dc.section === 0 && dc.dropped === 0, `a6) status.wakeCtx：ctx +1、hint +1（${J(dc)}）`)
  const df = delta(s0, s1, 'wakeFresh'); const dd = delta(s0, s1, 'wakeDigest')
  const out2 = await assemble([IDENT, { name: 'fish:wake', order: 8700, text: content(DG_BG) }], [])
  const s2 = status()
  const old = out2.sections.find((s) => s.name === 'fish:wake')
  ok(own.text === `${TURN_NOTE}\n\n${old.text}`, 'a7) 同一份处境：context 这条路改出来的字 = 开头那句 + 空行 + fish:wake 段那条路改出来的字（卡片、便条说明都挂在处境里）')
  ok(J(df) === J(delta(s1, s2, 'wakeFresh')) && J(dd) === J(delta(s1, s2, 'wakeDigest')) && dd.fixed === 1, `a8) 计数两条路一样（wakeFresh ${J(df)}，wakeDigest ${J(dd)}）`)
  ok(J(delta(s1, s2, 'wakeCtx')) === J({ ctx: 0, section: 1, hint: 0, dropped: 0 }), 'a9) 老路（fish:wake 段有处境）记 wakeCtx.section')
}
// ---- b. B 站那一行另外两种开头 ----
{
  const mine = (await assemble([IDENT, HINT_SEC()], ctxList(ctxOf(content(DG_MINE))))).contexts[1].text
  const mineOld = (await assemble([IDENT, { name: 'fish:wake', text: content(DG_MINE) }], [])).sections[1].text
  ok(mine.includes('最近你自己又翻到了 2 条') && !mine.includes('dsh-fish 最近在后台刷到了'), 'b1) 走 context 时「你自己又翻到了」照上游（1.1.4 起是真话）')
  ok(mineOld.includes('dsh-fish 最近在后台刷到了 2 条') && !mineOld.includes('最近你自己又翻到了'), 'b2) 同一行走 fish:wake 段那条路（1.1.4 以前开头不实）：照旧换')
  const mix = (await assemble([IDENT, HINT_SEC()], ctxList(ctxOf(content(DG_MIX))))).contexts[1].text
  ok(mix.includes('最近攒下了 2 条') && mix.includes('bili_humanism_read') && !mix.includes('bili_watch'), 'b3) 混着的：开头照上游，最后那句照换')
  const keep = visible
  visible = ['her_recall', 'her_note', 'web_fetch']
  const s0 = status()
  const noRead = (await assemble([IDENT, HINT_SEC()], ctxList(ctxOf(content(DG_BG))))).contexts[1].text
  const s1 = status()
  visible = keep
  ok(!noRead.includes('想看哪条') && delta(s0, s1, 'wakeDigest').dropped === 1, 'b4) 读不了视频：最后那句整句去掉，记 wakeDigest.dropped')
  const s2 = status()
  const odd = (await assemble([IDENT, HINT_SEC()], ctxList(ctxOf(content(DG_BG.replace('用 bili_look 打开它', '用 bili_look 点开它')))))).contexts[1].text
  const s3 = status()
  ok(odd.includes('用 bili_look 点开它') && delta(s2, s3, 'wakeDigest').missed === 1, 'b5) 上游改了最后那句：整行原样，记 missed（「后台自动刷到了」开头也认作这一行）')
}
// ---- c. 没叫醒、宿主压掉了 context、接不了手 ----
{
  const s0 = status()
  const empty = await assemble([IDENT, HINT_SEC()], ctxList(''))
  const s1 = status()
  ok(empty.contexts[1].name === 'fish:wake-now' && empty.contexts[1].text === '' && empty.sections[1].text === HINT, 'c1) 没叫醒（fish:wake-now 是空的）：原样留着、不换名')
  ok(J(delta(s0, s1, 'wakeCtx')) === J({ ctx: 0, section: 0, hint: 1, dropped: 0 }) && J(delta(s0, s1, 'wakeFresh')) === J({ kept: 0, dropped: 0 }), 'c2) 空的只计 hint')
  const blank = await assemble([IDENT, HINT_SEC()], ctxList('  \n'))
  ok(blank.contexts[1].name === 'fish:wake-now' && blank.contexts[1].text === '  \n', 'c3) 只有空白：也原样')
  const s2 = status()
  const supp = await assemble([IDENT, HINT_SEC()], [{ name: 'working-directory:current', text: 'cwd: x' }])
  const s3 = status()
  ok(supp.sections[1].text === HINT && delta(s2, s3, 'wakeCtx').hint === 1, 'c4) 宿主压掉了可选 context（fish:wake 段正好是那句说明）：不挂卡片说明，记 hint')
  ok((await assemble([IDENT, HINT_SEC()], undefined)).sections[1].text === HINT, 'c5) 组装结果里没有 contexts：fish:wake 段照样原样')
  const s4 = status()
  const fnText = () => 'x'
  const weird = await assemble([IDENT, HINT_SEC()], [{ name: 'fish:wake-now', text: fnText }])
  const s5 = status()
  ok(weird.contexts[0].name === 'fish:wake-now' && weird.contexts[0].text === fnText && delta(s4, s5, 'wakeCtx').dropped === 1, 'c6) fish:wake-now 的字不是字符串：原样留着，记 dropped')
  ok((await assemble([IDENT, { name: 'fish:wake', text: '' }], [])).sections[1].text === '', 'c7) 老样子、没叫醒（fish:wake 段是空的）：还是空的')
}
// ---- d. 宿主发请求前重取 context（照 SystemPrompt.refreshContext / renderContextSections 抄的最小版）----
{
  const resolveContext = (entry, c) => ({ name: entry.name, text: typeof entry.text === 'function' ? entry.text(c) : entry.text, ...(entry.interpolate !== undefined ? { interpolate: entry.interpolate } : {}) })
  const refresh = (assembly, providers) => ({ ...assembly, contexts: assembly.contexts.map((a) => { const p = providers.get(a.name); return p === undefined ? a : resolveContext(p, {}) }) })
  const render = (assembly) => assembly.contexts.map((c) => ({ name: c.name, text: c.text })).filter((s) => s.text.length > 0)
  const raw = ctxOf(content(DG_BG))
  const providers = new Map([
    ['working-directory:current', { name: 'working-directory:current', text: () => 'cwd: x' }],
    ['fish:wake-now', { name: 'fish:wake-now', interpolate: false, text: () => raw }],
    ['fish:cue', { name: 'fish:cue', interpolate: false, text: () => '' }],
  ])
  const assembled = await assemble([IDENT, HINT_SEC()], [...providers.values()].map((p) => resolveContext(p, {})))
  const body = render(refresh(assembled, providers)).map((s) => s.text).join('\n\n')
  ok(body.includes('这一轮没人找你，是定时叫的') && !body.includes('这一次是你自己醒的'), 'd1) 宿主重取 context：桥换了名的那一条没有 provider，用的是改过的字')
  const inPlace = { ...assembled, contexts: assembled.contexts.map((c) => (c.name === 'local-bridge:wake-now' ? { ...c, name: 'fish:wake-now' } : c)) }
  ok(render(refresh(inPlace, providers)).map((s) => s.text).join('\n\n') === `cwd: x\n\n${raw}`, 'd2) 对照：在原名上改字，重取时就被 dsh-fish 的原文盖回去（所以要换名）')
}
// ---- e. 第 48 条：her_recall 的来路、截断说明、来源计数（合成的 1.1.5 起的行；id 是真的事件）----
const store = await import(FL('store.js'))
const ev = { day: 1, stage: 1, source: 'system' }
const WHO = { id: 'owner', name: '' }
{
  await store.appendEvent({ type: 'heard', text: '明天一起去吃那家火锅', who: WHO }, ev, FISHROOT)
  await store.appendEvent({ type: 'heard', text: '下周三去公园', scene: 'group', who: WHO }, ev, FISHROOT)
  await store.appendEvent({ type: 'utterance', text: '她说：我也想去' }, { ...ev, source: 'tool' }, FISHROOT)
  const evs = (await store.readEvents(FISHROOT)).events
  const hid = evs.filter((e) => e.type === 'heard').map((e) => e.id)
  const uid = evs.find((e) => e.type === 'utterance')?.id
  ok(hid.length === 2 && typeof uid === 'string', `e0) 事件流里两条 heard（带 who）、一条她的话（dsh-fish ${FISH_VER} 真的 appendEvent）`)
  const text = [
    '你翻到的：',
    '（这次摆出来的：你说的 1 条、她说的 3 条。）',
    `- 2026-12-01 10:00（1 天前）｜她说：明天一起去吃那家火锅（只记了她当时那句话的开头这一段）（${hid[0]}）｜亲见`,
    `- 2026-12-01 11:00（1 天前）｜她在群里说：下周三去公园（${hid[1]}）｜亲见`,
    `- 2026-12-01 12:00（1 天前）｜她说：我也想去（${uid}）｜自记`,
    '- 2026-11-30 09:00（2 天前）｜她说：不在事件流里的一条（ev_01KZZZZZZZZZZZZZZZZZZZZZZZ）｜亲见',
  ].join('\n')
  const s0 = status().heardBridge
  const d = await postExec({ name: 'her_recall', arguments: { query: 'x' }, agent: main }, { value: { found: true, text } })
  const got = Object.hasOwn(d, 'value') ? String(d.value.text) : text
  await assemble([IDENT], [])
  const s1 = status().heardBridge
  const g = got.split('\n')
  ok(g[1] === `（这次摆出来的：你说的 1 条、${OWNER}说的 3 条。）`, `e1) 来源计数那一行：代称换成主人的叫法（${g[1]}）`)
  ok(g[2] === `- 2026-12-01 10:00（1 天前）｜${OWNER}说：明天一起去吃那家火锅（只记了${OWNER}当时那句话的开头这一段）（${hid[0]}）｜亲见`, 'e2) 被截过的 heard：开头和截断说明都换，来路标记原样')
  ok(g[3] === `- 2026-12-01 11:00（1 天前）｜${OWNER}在群里说：下周三去公园（${hid[1]}）｜亲见`, 'e3) 群里的 heard（行尾带来路）')
  ok(g[4] === text.split('\n')[4] && g[5] === text.split('\n')[5], 'e4) 她自己的话正好以「她说：」开头、事件流里没有的 heard：都不换')
  ok(s1.recallRelabeled - s0.recallRelabeled === 2 && s1.recallKept - s0.recallKept === 2 && s1.recallTally - s0.recallTally === 1, `e5) 计数：relabeled +2、kept +2、recallTally +1（${s1.recallRelabeled - s0.recallRelabeled}/${s1.recallKept - s0.recallKept}/${s1.recallTally - s0.recallTally}）`)
  const onlyMine = `你翻到的：\n（这次摆出来的：你说的 1 条、她说的 0 条。）\n- 2026-12-01 12:00（1 天前）｜今天天气好（${uid}）｜自记`
  const d2 = await postExec({ name: 'her_recall', arguments: { query: 'x' }, agent: main }, { value: { found: true, text: onlyMine } })
  ok(Object.hasOwn(d2, 'value') && String(d2.value.text).split('\n')[1] === `（这次摆出来的：你说的 1 条、${OWNER}说的 0 条。）`, 'e6) 只有她的话：计数行也换')
  const oldLine = `你翻到的：\n- 2026-12-01 10:00（1 天前）｜她在群里说：下周三去公园（${hid[1]}）`
  const d3 = await postExec({ name: 'her_recall', arguments: { query: 'x' }, agent: main }, { value: { found: true, text: oldLine } })
  ok(Object.hasOwn(d3, 'value') && String(d3.value.text) === oldLine.replace('｜她在群里说：', `｜${OWNER}在群里说：`), 'e7) 1.1.5 以前的行（行尾就是（id））：照旧换')
  const d4 = await postExec({ name: 'her_recall', arguments: { query: 'x' }, agent: { session: { id: 'session-other', header: { cwd: tmp } } } }, { value: { found: true, text } })
  ok(!Object.hasOwn(d4, 'value'), 'e8) 她工作区外的 her_recall：不动')
}
// ---- f. 第 53 条切行尾的顺序：来路 → 编号 → 改口说明 → 截断说明（只查源码；注记本身另有测试）----
ok(readFileSync(pluginPath, 'utf8').includes('      cut(RECALL_SRC_TAG_RE)\n      cut(RECALL_ID_RE)\n      cut(RECALL_REVISE_RE)\n      cut(RECALL_EXCERPT_RE)\n'), 'f1) 第 53 条切行尾：先切来路、编号、改口说明、截断说明')
// ---- g. dsh-fish 1.1.5 或更新：拿它真的常量和渲染再核一遍 ----
if (!NEW_FISH) skip(`g) 这一版 dsh-fish（${FISH_VER}）处境还不走 context、her_recall 没有来路标记`)
else {
  const identityLib = await import(FL('identity.js'))
  const sched = await import(FL('scheduler.js'))
  const recallLib = await import(FL('recall.js'))
  const pron = await import(FL('pronoun.js'))
  ok(identityLib.WAKE_HINT === HINT && identityLib.WAKE_NOW_SECTION === 'fish:wake-now', `g1) dsh-fish ${FISH_VER} 的 WAKE_HINT、WAKE_NOW_SECTION 和桥认的一样`)
  const items = (mine) => [{ bvid: 'BV1aa411c7aa', title: '假标题1', mine: mine[0] }, { bvid: 'BV1bb411c7bb', title: '假标题2', mine: mine[1] }]
  const heads = [[false, false], [true, true], [true, false]].map((m) => sched.browseDigestLine(items(m)).split(' ')[0])
  ok(J(heads) === J(['最近后台自动刷到了', '最近你自己又翻到了', '最近攒下了']), `g2) 真的 browseDigestLine 三种开头（${heads.join(' / ')}）`)
  const real = (await assemble([IDENT, HINT_SEC()], ctxList(`${identityLib.WAKE_TURN_NOTE}\n\n${sched.browseDigestLine(items([false, false]), { stale: 3 })}`))).contexts[1]
  ok(real.name === 'local-bridge:wake-now' && real.text.includes('bili_humanism_read') && !real.text.includes('bili_look') && real.text.includes('是一周以前的，这里不列'), 'g3) 真的那一行：最后那句和「没摆出来」都换了')
  const hid = (await store.readEvents(FISHROOT)).events.filter((e) => e.type === 'heard').map((e) => e.id)
  ok(pron.pronounFor(FISHROOT) === '她', 'g4) dsh-fish 按 config 读到代称「她」')
  const rendered = pron.fillOwner(recallLib.renderRecall([
    { id: hid[0], date: '2026-12-01', clock: '10:00', ago: 1, type: 'heard', text: '明天一起去吃那家火锅，记得提前订位置不然又排不上…', scene: '', sourceTag: '亲见' },
    { id: hid[1], date: '2026-12-01', clock: '11:00', ago: 1, type: 'heard', text: '下周三去公园', scene: 'group', sourceTag: '亲见' },
  ], {}), '她')
  const d = await postExec({ name: 'her_recall', arguments: { query: 'x' }, agent: main }, { value: { found: true, text: rendered } })
  const got = Object.hasOwn(d, 'value') ? String(d.value.text) : rendered
  ok(!/她说：|她在群里说：|她当时|、她说的/.test(got) && got.includes(`${OWNER}说的 2 条`) && got.includes(`｜${OWNER}在群里说：下周三去公园`), `g5) 真的 renderRecall 的结果：heard 行、截断说明、计数行里的「她」都换成「${OWNER}」`)
}

for (const dispose of effects) if (typeof dispose === 'function') dispose()
process.exit()
