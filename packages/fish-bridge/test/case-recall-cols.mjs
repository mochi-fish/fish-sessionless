// her_recall 列表行（id）后面的栏：dsh-fish 1.1.5–1.1.7 是一栏来路「｜亲见」这样，1.2.0 起是「｜记法：…」「｜来路：…」两栏（各自可能没有），
// 1.3.0 起带词翻找时最后再接一栏「｜覆盖 N%」。第 53 条（相对日期注记）切行尾、第 48 条（heard 换成主人的叫法）认行尾编号，几种都要认；
// 没有栏的老写法照旧。认不出时第 53 条会把整条行尾当正文交给注记：截过的那一句末尾不再是「…」，截断处的说法会照没截的标。
// 用法：FISH_DIR=<dsh-fish 包目录> node case-recall-cols.mjs <桥副本> <临时目录>（平常经 test-bridge-suite.mjs 跑，主人叫「兔」那份假身份）
// 行都照 dsh-fish 1.3.0 recall.js renderRecall 的拼法合成，所以钉的 dsh-fish 是哪一版都能跑；heard 的编号用 dsh-fish 真的 appendEvent 写进假事件流。
// 另有 1.2.0 的两处写法：带 relay 记号的 heard 写「{T}说（转来的）：」，身份段放行那一行写「另外，{T}还给了这几样：…」。
// dsh-fish 是 1.2.0 或更新时，另拿它真的 renderRecall、toolBrief 再核一组（老版本打 SKIP）。只用合成数据，不出网。
import { need } from './_lib/upstream.mjs'
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
const [pluginPath, tmp] = process.argv.slice(2)
if (!pluginPath || !tmp) throw new Error('usage: node case-recall-cols.mjs <bridge copy> <tmp dir>')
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
const OWNER = '兔' // 套件那份假身份里主人的叫法
const FL = (f) => pathToFileURL(join(fishPkg, 'lib', f)).href
const cmpVer = (v, w) => { const a = String(v).split(/[.-]/).slice(0, 3).map(Number); const b = w.split('.').map(Number); for (let i = 0; i < 3; i++) if ((a[i] || 0) !== b[i]) return (a[i] || 0) - b[i]; return 0 }

// ---- 假宿主 ----
const l = {}; const effects = []
const visible = ['her_recall', 'her_note', 'bili_humanism_read', 'web_fetch']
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
const runChain = (hooks, args, last) => { const go = (i) => (i < hooks.length ? hooks[i](...args, () => go(i + 1)) : Promise.resolve(last)); return go(0) }
const assemble = (sections) => runChain((l['system-prompt/assemble'] ?? []).slice(), [null, { agent: main }], { sections, contexts: [], tools: [], variables: {} })
const fishIdentity = async (text) => { const a = { sections: [{ name: 'fish:identity', order: 100, text }], contexts: [], tools: [], variables: {} }; await runChain((l['system-prompt/assemble'] ?? []).slice(), [null, { agent: main }], a); return String(a.sections.find((s) => s.name === 'fish:identity')?.text ?? '') }
const ALLOW_TRUE = `另外，${'兔'}还放行了这几样：web_fetch、bili_humanism_read。它们也在你手边。` // 桥换上去的：列着的 + 她看得见的 bili_humanism_*
const status = async () => { await assemble([{ name: 'fish:identity', order: 100, text: '# 身份' }]); return JSON.parse(readFileSync(join(PDIR, 'local-bridge.status.json'), 'utf8')) } // 组装一次，桥把攒着的计数落盘
const postExec = (exec, result) => { const hs = (l['tools/post-execute'] ?? []).slice(); const go = (i) => (i < hs.length ? hs[i](exec, result, () => go(i + 1)) : Promise.resolve({ kind: 'accept' })); return go(0) }
const recall = async (text) => {
  const d = await postExec({ name: 'her_recall', arguments: { query: 'x' }, agent: main }, { value: { found: true, text } })
  return Object.hasOwn(d, 'value') ? String(d.value.text) : text
}
const SWITCH = join(PDIR, 'local-bridge.reldate.json')
const relDates = (on) => writeFileSync(SWITCH, on ? '{"tools":true}' : '{"tools":false}')
const D3 = '三天后（=2026-12-04 周五）' // 2026-12-01 10:00 说的「三天后」
const D1 = '明天（=2026-12-02 周三）'
const rowsOf = (s) => s.split('\n').filter((x) => x.startsWith('- '))

// 行尾的几种写法（照 renderRecall：（编号）后面依次是记法、来路、覆盖率；来路在按编号取那条路上可能带「（依据）」）
const TAILS = {
  '1.1.5 以前（行尾就是编号）': '',
  '1.1.5–1.1.7 一栏来路': '｜未验',
  '1.2.x 记法、来路两栏': '｜记法：她写下的｜来路：未验',
  '1.2.x 只有记法': '｜记法：她写下的',
  '1.3.0 两栏 + 覆盖率': '｜记法：她写下的｜来路：未验｜覆盖 37%',
  '1.3.0 只有覆盖率': '｜覆盖 5%',
  '1.3.0 只有记法 + 覆盖率': '｜记法：她写下的｜覆盖 100%',
}
const H = '你翻到的：'
const row = (body, tail, id = 'ev_u1') => `- 2026-12-01 10:00（6 天前）｜${body}（${id}）${tail}`

// ---- a. 第 53 条：日期注记开着，切行尾认得这几种 ----
relDates(true)
{
  let i = 0
  for (const [name, tail] of Object.entries(TAILS)) {
    i += 1
    const full = row('那件事三天后见分晓', tail)
    const gotFull = rowsOf(await recall(`${H}\n${full}`))[0]
    ok(gotFull === row(`那件事${D3}见分晓`, tail), `a${i}a) ${name}：没截过的那一句照标，行尾原样接在后面（${gotFull}）`)
    const cut = `${H}\n${row('那件事三天后…', tail)}`
    const gotCut = await recall(cut)
    ok(gotCut === cut, `a${i}b) ${name}：截过的那一句，截断处的说法不标、整份原样交回`)
  }
}
{
  const anchor = `${H}\n${row('记下了——当时你在说「明天去看海」', '｜记法：她写下的｜覆盖 100%')}`
  ok(await recall(anchor) === anchor, 'a8) 「——当时你在说「…」」那一截 + 记法 + 覆盖率：那一截不标')
  const revise = `${H}\n${row('那件事三天后…（推翻了 ev_x，那是更早说的）', '｜记法：她写下的｜来路：未验｜覆盖 12%')}`
  ok(await recall(revise) === revise, 'a9) 改口说明 + 三栏：截断处不标')
  const byIdCut = `你按编号取到的那一条：\n- 2026-12-01 10:00｜那件事三天后…（ev_u1）｜记法：她写下的｜来路：亲见（合成的依据）`
  ok(await recall(byIdCut) === byIdCut, 'a10) 按编号取（1.2.x，来路后面带「（依据）」）：截断处不标')
  const byIdFull = `你按编号取到的那一条：\n- 2026-12-01 10:00｜那件事三天后见分晓（ev_u1）｜记法：她写下的｜来路：亲见（合成的依据）`
  ok(rowsOf(await recall(byIdFull))[0] === `- 2026-12-01 10:00｜那件事${D3}见分晓（ev_u1）｜记法：她写下的｜来路：亲见（合成的依据）`, 'a11) 按编号取、没截过：照标，依据原样留在行尾')
}
// 正文里本来就有「覆盖」两个字：只切行末那一栏，正文不动
{
  const mid = rowsOf(await recall(`${H}\n${row('明天雪会覆盖 80% 的山头', '｜记法：她写下的｜来路：未验｜覆盖 37%')}`))[0]
  ok(mid === row(`${D1}雪会覆盖 80% 的山头`, '｜记法：她写下的｜来路：未验｜覆盖 37%'), `a12) 正文里有「覆盖 80%」：只标「明天」，正文和行尾三栏原样（${mid}）`)
  const midCut = `${H}\n${row('雪会覆盖 80% 的山头，明天…', '｜记法：她写下的｜覆盖 37%')}`
  ok(await recall(midCut) === midCut, 'a13) 正文里有「覆盖」、又截在「明天」上：不标')
  const noTail = `${H}\n- 2026-12-01 10:00（6 天前）｜明天云层覆盖 50%`
  ok(rowsOf(await recall(noTail))[0] === `- 2026-12-01 10:00（6 天前）｜${D1}云层覆盖 50%`, 'a14) 行末正好是正文里的「覆盖 50%」（前面没有「｜」，不是那一栏）：不当栏切，照标')
}
// 开关关着：几种行尾都原样交回
relDates(false)
{
  let same = 0
  for (const tail of Object.values(TAILS)) {
    const t = `${H}\n${row('那件事三天后见分晓', tail)}\n${row('那件事三天后…', tail)}`
    if (await recall(t) === t) same += 1
  }
  ok(same === Object.keys(TAILS).length, `a15) 日期注记关着：${Object.keys(TAILS).length} 种行尾都原样交回`)
}

// ---- b. 第 48 条：heard 那几行换成主人的叫法，行尾编号几种写法都认 ----
const store = await import(FL('store.js'))
const ev = { day: 1, stage: 1, source: 'system' }
const WHO = { id: 'owner', name: '' }
await store.appendEvent({ type: 'heard', text: '早上好', who: WHO }, ev, FISHROOT)
await store.appendEvent({ type: 'heard', text: '下周三去公园', scene: 'group', who: WHO }, ev, FISHROOT)
await store.appendEvent({ type: 'utterance', text: '她说：我也想去' }, { ...ev, source: 'tool' }, FISHROOT)
const evs = (await store.readEvents(FISHROOT)).events
const hid = evs.filter((e) => e.type === 'heard').map((e) => e.id)
const uid = evs.find((e) => e.type === 'utterance')?.id
ok(hid.length === 2 && typeof uid === 'string', `b0) 事件流里两条 heard、一条她的话（dsh-fish ${FISH_VER} 真的 appendEvent）`)
{
  const R = (body, id, tail) => `- 2026-12-01 10:00（1 天前）｜${body}（${id}）${tail}`
  const rows = [
    [R('她说：早上好', hid[0], '｜亲见'), R(`${OWNER}说：早上好`, hid[0], '｜亲见'), '1.1.5–1.1.7 一栏'],
    [R('她说：早上好', hid[0], '｜记法：听到｜来路：亲见'), R(`${OWNER}说：早上好`, hid[0], '｜记法：听到｜来路：亲见'), '1.2.x 两栏'],
    [R('她在群里说：下周三去公园', hid[1], '｜记法：群里听到｜来路：亲见｜覆盖 40%'), R(`${OWNER}在群里说：下周三去公园`, hid[1], '｜记法：群里听到｜来路：亲见｜覆盖 40%'), '1.3.0 两栏 + 覆盖率'],
    ['  接的是她说过的「早上好」（2026-12-01）', `  接的是${OWNER}说过的「早上好」（2026-12-01）`, '挂在上一行（1.3.0 行尾）下面的接续行'],
    [R('她说：雪覆盖 80% 了', hid[0], '｜覆盖 12%'), R(`${OWNER}说：雪覆盖 80% 了`, hid[0], '｜覆盖 12%'), '只有覆盖率、正文里也有「覆盖」'],
    [R('她说：早上…（只记了她当时那句话的开头这一段）', hid[0], '｜记法：听到｜来路：亲见｜覆盖 40%'), R(`${OWNER}说：早上…（只记了${OWNER}当时那句话的开头这一段）`, hid[0], '｜记法：听到｜来路：亲见｜覆盖 40%'), '截过的 heard + 三栏'],
    [R('她在群里说：下周三去公园', hid[1], ''), R(`${OWNER}在群里说：下周三去公园`, hid[1], ''), '1.1.5 以前（行尾就是编号）'],
    [R('她说：我也想去', uid, '｜记法：她写下的｜覆盖 10%'), R('她说：我也想去', uid, '｜记法：她写下的｜覆盖 10%'), '她自己的话正好以「她说：」开头（不是 heard）：不换'],
    ['  接的是她说过的「我也想去」（2026-12-01）', '  接的是她说过的「我也想去」（2026-12-01）', '挂在不是 heard 的那一行下面的接续行：不换'],
    [`  这句改的是（2026-12-01）：她说：早上好（${hid[0]}）`, `  这句改的是（2026-12-01）：${OWNER}说：早上好（${hid[0]}）`, '有日期的改口引用按行尾 heard 编号换称呼'],
    [`  这句改的是（2026-12-01）：她说：我也想去（${uid}）`, `  这句改的是（2026-12-01）：她说：我也想去（${uid}）`, '带日期的自记引用保留原字'],
  ]
  const s0 = (await status()).heardBridge
  const got = (await recall(['你翻到的：', ...rows.map((r) => r[0])].join('\n'))).split('\n').slice(1)
  rows.forEach(([, want, name], i) => ok(got[i] === want, `b${i + 1}) ${name}（${got[i]}）`))
  const s1 = (await status()).heardBridge
  ok(s1.recallRelabeled - s0.recallRelabeled === 8 && s1.recallKept - s0.recallKept === 3, `b12) 计数：relabeled +8、kept +3（${s1.recallRelabeled - s0.recallRelabeled}/${s1.recallKept - s0.recallKept}）`)
}

// ---- c. 第 53 条切行尾的顺序：覆盖率 → 记法 / 来路 → 编号 → 改口说明 → 截断说明（只查源码）----
ok(readFileSync(pluginPath, 'utf8').includes('      cut(RECALL_COVER_RE) // 1.3.0：覆盖率在最后，先切它\n      cut(RECALL_SRC_TAG_RE)\n      cut(RECALL_ID_RE)\n      cut(RECALL_REVISE_RE)\n      cut(RECALL_EXCERPT_RE)\n'), 'c1) 第 53 条切行尾：先切覆盖率，再切记法 / 来路、编号、改口说明、截断说明')

// ---- e. 第 48 条：1.2.0 起带 relay 记号的 heard 写「{T}说（转来的）：」，换成「主人说（转来的）：」 ----
{
  const R = (body, id, tail) => `- 2026-12-01 11:00（1 天前）｜${body}（${id}）${tail}`
  const text = [
    '你翻到的：',
    R('她说（转来的）：明天见', hid[0], '｜记法：听到｜来路：转述'),
    R('她在群里说（转来的）：下周三去公园', hid[1], '｜记法：群里听到｜来路：转述｜覆盖 20%'),
    R('她说（转来的）：不在事件流里的一条', 'ev_01KZZZZZZZZZZZZZZZZZZZZZZZ', '｜记法：听到｜来路：转述'),
  ].join('\n')
  const got = (await recall(text)).split('\n')
  ok(got[1] === R(`${OWNER}说（转来的）：明天见`, hid[0], '｜记法：听到｜来路：转述'), `e1) 私聊转来的那句：「她说（转来的）：」换成「${OWNER}说（转来的）：」（${got[1]}）`)
  ok(got[2] === R(`${OWNER}在群里说（转来的）：下周三去公园`, hid[1], '｜记法：群里听到｜来路：转述｜覆盖 20%'), `e2) 群里转来的那句 + 覆盖率（${got[2]}）`)
  ok(got[3] === text.split('\n')[3], 'e3) 编号不是 heard 的：不换')
  const only = `你翻到的：\n${R('她在群里说（转来的）：下周三去公园', hid[1], '｜记法：群里听到｜来路：转述')}`
  ok(await recall(only) === only.replace('｜她在群里说（转来的）：', `｜${OWNER}在群里说（转来的）：`), 'e4) 整份只有一行「在群里说（转来的）：」、没有来源计数那一行：也先认得出要换（RECALL_HEARD_HINT）')
}
// ---- f. 身份段放行那一行：1.2.0 起写「还给了这几样」，两种说法都换成主人放行的、她看得见的那一行，不留两行 ----
{
  const body = (line) => ['## 我手上有什么', '你手上有 her_recall。', line, '有人问你某个工具叫什么名字，先看你手上有没有。'].join('\n')
  const count = (s) => s.split('它们也在你手边。').length - 1
  const gotNew = await fishIdentity(body('另外，她还给了这几样：web_fetch。它们也在你手边。'))
  ok(gotNew.includes(ALLOW_TRUE) && !gotNew.includes('还给了') && count(gotNew) === 1, `f1) 1.2.0 的「另外，她还给了这几样：…」：换成「${ALLOW_TRUE}」，只剩一行`)
  const gotOld = await fishIdentity(body('另外，她还放行了这几样：web_fetch。它们也在你手边。'))
  ok(gotOld === gotNew, 'f2) 1.1.x 的「还放行了这几样」：换出来逐字一样')
  const gotNone = await fishIdentity(body(''))
  ok(gotNone.includes(`另外，${OWNER}还放行了这几样：bili_humanism_read。它们也在你手边。`) && count(gotNone) === 1, 'f3) 上游没有这一行（allow 是空的）：桥补自己那一行（只有她看得见的 bili_humanism_*）')
}

// ---- d. dsh-fish 1.2.0 或更新：拿它真的 renderRecall 拼一份带词翻找的结果、真的 toolBrief 拼放行那一行 ----
if (cmpVer(FISH_VER, '1.2.0') < 0) skip(`d) 这一版 dsh-fish（${FISH_VER}）的 her_recall 行尾还没有记法、来路两栏`)
else {
  const recallLib = await import(FL('recall.js'))
  const pron = await import(FL('pronoun.js'))
  const COVER = cmpVer(FISH_VER, '1.3.0') >= 0
  const rendered = pron.fillOwner(recallLib.renderRecall([
    { id: hid[0], date: '2026-12-01', clock: '10:00', ago: 1, type: 'heard', text: '明天一起去吃火锅', scene: '', recordTag: '听到', sourceTag: '亲见', coverage: 40 },
    { id: uid, date: '2026-12-01', clock: '10:00', ago: 1, type: 'utterance', text: '那件事三天后见分晓', recordTag: '她写下的', sourceTag: '未验', coverage: 60 },
    { id: uid, date: '2026-12-01', clock: '10:00', ago: 1, type: 'utterance', text: '那件事三天后…', recordTag: '她写下的', coverage: 30 },
  ], { query: '三天后' }), '她')
  const rows = rowsOf(rendered)
  const tailOf = (x) => x.slice(x.lastIndexOf('（'))
  ok(rows.length === 3 && rows.every((x) => /（[^（）]+）｜记法：/.test(x)) && rows.every((x) => /｜覆盖 \d{1,3}%$/.test(x) === COVER),
    `d1) dsh-fish ${FISH_VER} 真的 renderRecall：三行都在编号后面接记法${COVER ? '，行末是「｜覆盖 N%」' : '，没有覆盖率'}`)
  relDates(true)
  const got = rowsOf(await recall(rendered))
  relDates(false)
  ok(got.length === 3 && got.every((x, i) => tailOf(x) === tailOf(rows[i])), 'd2) 过完桥：每一行的编号和后面几栏原样留在行末')
  ok(got[0].includes(`｜${OWNER}说：${D1}一起去吃火锅（${hid[0]}）`), `d3) heard 那一行换成主人的叫法、「明天」照标（${got[0]}）`)
  ok(got[1] === rows[1].replace('三天后', D3) && got[2] === rows[2], 'd4) 她的话：没截过的照标，截过的那一句不标')
  const relayed = pron.fillOwner(recallLib.renderRecall([{ id: hid[1], date: '2026-12-01', clock: '11:00', ago: 1, type: 'heard', text: '下周三去公园', scene: 'group', relay: true, recordTag: '群里听到', sourceTag: '转述', coverage: 20 }], { query: '公园' }), '她')
  const relRow = rowsOf(relayed)[0] ?? ''
  const relGot = rowsOf(await recall(relayed))[0] ?? ''
  ok(/（转来的）：下周三去公园/.test(relRow) && relGot.includes(`｜${OWNER}在群里说（转来的）：下周三去公园（${hid[1]}）`), `d5) 真的 renderRecall 拼的「（转来的）」那一行：换成主人的叫法（${relGot}）`)
  const persona = await import(FL('persona.js'))
  const brief = pron.fillOwner(persona.toolBrief(['web_fetch']), '她')
  const gotBrief = await fishIdentity(brief)
  ok(brief.includes('另外，她还给了这几样：web_fetch。') && gotBrief.includes(ALLOW_TRUE) && !gotBrief.includes('还给了这几样') && gotBrief.split('它们也在你手边。').length === 2, `d6) 真的 toolBrief：放行那一行换成「${ALLOW_TRUE}」，只剩一行`)
}

for (const dispose of effects) if (typeof dispose === 'function') dispose()
process.exit()
