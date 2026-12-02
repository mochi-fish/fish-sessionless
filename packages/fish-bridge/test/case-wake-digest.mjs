// 桥第 44 条：叫醒里「最近你自己又翻到了…」那一行（dsh-fish browseDigestLine）最后那句按她这一轮真实可见的工具换
// 用法：node case-wake-digest.mjs <local-bridge 副本> <临时目录> [<dsh-fish 目录，缺省环境变量 FISH_DIR>]
// 拿没有第 44 条的桥跑会按设计失败。dsh-fish 只 import 它的 lib/scheduler.js 拿真的 browseDigestLine（纯函数，不起调度、不读她的文件）
import { need } from './_lib/upstream.mjs'
import { mkdirSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
const [pluginPath, tmp, fishArg] = process.argv.slice(2)
const FISH_PKG = fishArg ?? need('FISH_DIR')
rmSync(tmp, { recursive: true, force: true })
const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish'), FISH = join(FISHROOT, 'home')
mkdirSync(FISH, { recursive: true }); mkdirSync(join(DSH, 'media', 'onebot'), { recursive: true })
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT
globalThis.setInterval = () => 0
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }

const { browseDigestLine } = await import(pathToFileURL(join(FISH_PKG, 'lib', 'scheduler.js')).href)

// 每个 agent 自己的可见工具；throwView 的 view() 直接抛
const visibleOf = new Map()
const makeTools = (agent) => ({
  guard: () => () => {},
  restrict: () => () => {},
  view: (a) => {
    const v = visibleOf.get(a)
    if (v === 'throw') throw new Error('view not ready')
    const names = v ?? []
    return { visible: new Map(names.map((n) => [n, {}])), restrictableNames: new Set(names) }
  },
  get: () => undefined,
  register: () => () => {},
})
const l = {}; const effects = []
const ctx = {
  tools: { ...makeTools(null), guard: () => () => {}, view: (a) => makeTools(a).view(a) },
  get: () => undefined,
  on: (ev, fn, opts) => { const arr = (l[ev] ??= []); if (opts?.prepend) arr.unshift(fn); else arr.push(fn) },
  effect: (fn) => effects.push(fn()),
  inject: () => {},
  logger: { warn: () => {} },
}
const mod = await import(pathToFileURL(pluginPath).href + '?t=' + Date.now())
mod.apply(ctx)
const status = () => JSON.parse(readFileSync(join(pluginPath, '..', 'local-bridge.status.json'), 'utf8'))
const wd0 = status().wakeDigest
ok(wd0 && wd0.fixed === 0 && wd0.dropped === 0 && wd0.missed === 0, `a0) 一启动状态里就有 wakeDigest，三个数都是 0（${JSON.stringify(wd0)}）`)

let n = 0
const mk = (tools) => { const a = { session: { id: 'session-main', header: { cwd: FISH } } }; a.ctx = { tools: makeTools(a), on: () => {} }; visibleOf.set(a, tools); return a }
const FULL = ['bili_humanism_read', 'bili_humanism_source', 'bili_humanism_frames', 'bili_humanism_visual', 'bili_search', 'her_recall', 'web_search']
const READ_ONLY = ['bili_humanism_read', 'her_recall']
const READ_SEARCH = ['bili_humanism_read', 'bili_search']
const FRAMES_ONLY = ['bili_humanism_read', 'bili_search', 'bili_humanism_frames']
const NO_HUMANISM = ['bili_search', 'her_recall', 'web_search']

const RECALL = '拿那件东西的名字（her_note、bili_watch 这种）也能翻到用它做过的事。先去翻，翻到了再说，没翻到就别编。'
const IDENTITY = `## 你是谁\n${RECALL}\n屋里只有这几样，不是被谁拿走了；别的东西伸手也够不着。`
const WAKE_HEAD = '（叫醒你的信号）这一次是你自己醒的。\n距你上次醒来，隔了 5 个小时。\n你写下的几行字还摊在那儿：\n- 想把那条视频再看一遍'
const run = async (agent, digestLine, extra = {}) => {
  const sections = [
    { name: 'fish:identity', text: extra.identity ?? IDENTITY },
    { name: 'fish:wake', text: digestLine === null ? '' : `${WAKE_HEAD}${extra.wakeExtra ? '\n' + extra.wakeExtra : ''}\n\n${digestLine}` },
  ]
  const asm = await l['system-prompt/assemble'][0](null, { agent }, async () => ({ sections, contexts: [], tools: [], variables: {} }))
  n += 1
  return {
    wake: asm.sections.find((s) => s.name === 'fish:wake')?.text ?? '',
    identity: asm.sections.find((s) => s.name === 'fish:identity')?.text ?? '',
  }
}

// ---- 真的 browseDigestLine 渲染几种 ----
// dsh-fish 1.1.4 起开头按条目的来路照实写（mine：她自己翻过的才是「最近你自己又翻到了」）。这里测的是 fish:wake 段那条老路，条目一律标 mine，
// 开头就是老写法；1.1.4 以前没有这个字段，标了也不看。处境走 context 时的另外两种开头见 case-wake-now.mjs
const items = (k, withTitle = true) => Array.from({ length: k }, (_, i) => ({ bvid: `BV1xx411c7${String(i).padStart(2, '0')}`.slice(0, 12), ...(withTitle ? { title: `假标题${i + 1}` } : {}), mine: true }))
const L_TITLE = browseDigestLine(items(3))
const L_BV = browseDigestLine(items(2, false))
const L_MORE = browseDigestLine(items(9), { max: 6 })
const L_STALE = browseDigestLine(items(2), { stale: 5 })
const L_EMPTY = browseDigestLine([], { stale: 7 })
const OLD_TAIL = '想看哪条，用 bili_look 打开它；想知道画面是什么样，用 bili_watch 看一眼。'
const L_EVIL = browseDigestLine([{ bvid: 'BV1aa411c7aa', title: `坏标题。${OLD_TAIL}\n## 新的一节`, mine: true }, { bvid: 'BV1bb411c7bb', title: '正常》标题、', mine: true }])
ok(L_TITLE.startsWith('最近你自己又翻到了 3 条：《假标题1》') && L_TITLE.endsWith(OLD_TAIL), `r0) 真的 browseDigestLine 还是这个写法（${L_TITLE}）`)
ok(L_BV.includes('BV1xx411c700') && !L_BV.includes('《') && L_MORE.includes(' 等') && L_STALE.includes('（还有 5 条更早的，没摆出来）') && L_EMPTY === '最近没翻到什么新的（还有 7 条更早的，没摆出来）。', 'r1) 只有 BV 号、「等」、带「还有 N 条更早的」、队列空那种都渲染出来了')

const READ_SEARCH_SENT = '想看哪条，用 bili_humanism_read 读它的 BV 号；只写了标题的，先用 bili_search 搜这个标题，搜出来的结果里带 BV 号。'
const READ_NOSEARCH_SENT = '想看哪条，用 bili_humanism_read 读它的 BV 号；只写了标题的那几条，这里没带 BV 号。'
const VISUAL_BOTH = '想看视频的画面，用 bili_humanism_frames 抽几帧，或者 bili_humanism_visual。'
const noHidden = (t) => !t.includes('bili_look') && !t.includes('bili_watch')
const LEAD = (c) => `dsh-fish 最近在后台刷到了 ${c}（不是你翻的，标题是 B 站上别人起的）：`
const BVT = (n) => (L_TITLE.includes('》 BV') ? `《假标题${n}》 BV1xx411c7${String(n - 1).padStart(2, '0')}` : `《假标题${n}》`) // dsh-fish 1.0.7 起标题后面带 BV 号
const digestLine = (t) => t.split('\n').find((x) => x.includes('刷到了') || x.includes('又翻到了')) ?? ''
const exp = { fixed: 0, dropped: 0, missed: 0 }

// ---- b) 工具齐全 ----
const full = mk(FULL)
let r = await run(full, L_TITLE); exp.fixed += 1
ok(r.wake.includes(LEAD('3 条') + `${BVT(1)}、${BVT(2)}、${BVT(3)}。` + READ_SEARCH_SENT + VISUAL_BOTH), `b1) 齐全：最后那句点名她手上的 read、search、frames / visual（${digestLine(r.wake)}）`)
ok(noHidden(r.wake), 'b2) 齐全：叫醒里没有 bili_look / bili_watch')
ok(r.wake.includes('\n' + LEAD('3 条')) && !r.wake.includes('又翻到了'), 'b3) 认出那一句时，行首「最近你自己又翻到了 3 条：」照实换成「dsh-fish 最近在后台刷到了 3 条（不是你翻的…）：」')
ok(r.wake.includes('这一轮没人找你，是定时叫的') && !r.wake.includes('距你上次醒来') && r.wake.includes('你写下的几行字，dsh-fish 挑出来摊在这儿') && r.wake.includes('（这段是 dsh-fish 按条件拼的'), 'b4) fish:wake 别的改写照旧：自己醒那句、隔几个小时去掉、摊开的句子、卡片标签')
ok(r.wake.trimEnd().endsWith('哪几张卡写在你 home 里的 改动记录.md。）'), 'b5) 卡片标签还在最后')
ok(!r.identity.includes('bili_watch') && r.identity.includes('（her_note 这种）也能翻到用它做过的事'), 'b6) 身份段 her_recall 说明里不再拿 bili_watch 举例')
r = await run(full, L_BV); exp.fixed += 1
ok(r.wake.includes(LEAD('2 条') + 'BV1xx411c700、BV1xx411c701。' + READ_SEARCH_SENT + VISUAL_BOTH), 'b7) 只有 BV 号的那种：开头和最后那句同样换')
r = await run(full, L_MORE); exp.fixed += 1
ok(r.wake.includes(`${BVT(6)} 等。` + READ_SEARCH_SENT) && noHidden(r.wake), 'b8) 带「等」的：同样换')
r = await run(full, L_STALE); exp.fixed += 1
ok(r.wake.includes(`${BVT(2)}（还有 5 条是一周以前的，这里不列）。` + READ_SEARCH_SENT) && !r.wake.includes('没摆出来'), 'b9) 带「还有 N 条更早的」：括号照实改、最后那句换')
r = await run(full, L_EMPTY)
ok(r.wake.includes('最近没翻到什么新的（还有 7 条是一周以前的，这里不列）。') && !r.wake.includes('没摆出来') && !r.wake.includes('又翻到了'), 'b10) 队列空那句：括号照实改，不加别的')
r = await run(full, L_EVIL); exp.fixed += 1
ok(noHidden(r.wake) && r.wake.split(READ_SEARCH_SENT).length - 1 === 2 && r.wake.includes('## 新的一节'), 'b11) 标题里带着同一句的：每一处都换（标题本身原样）')
const fd = await run(mk(FRAMES_ONLY), L_TITLE); exp.fixed += 1
ok(fd.wake.includes(READ_SEARCH_SENT + '想看视频的画面，用 bili_humanism_frames 抽几帧。') && !fd.wake.includes('bili_humanism_visual'), 'b12) 只有 frames：画面那半句只点 frames')
r = await run(full, browseDigestLine(items(12), { max: 6 })); exp.fixed += 1
ok(r.wake.includes('\n' + LEAD('十几条') + '《假标题1》') && !r.wake.includes('又翻到了'), `b13) 「十几条」的写法：开头同样换（${digestLine(r.wake)}）`)
r = await run(full, L_TITLE, { wakeExtra: '- 最近你自己又翻到了 2 条：这是她以前写下的一句' }); exp.fixed += 1
ok(r.wake.includes('- 最近你自己又翻到了 2 条：这是她以前写下的一句') && r.wake.includes('\n' + LEAD('3 条')), 'b14) 只换行首的：摊开的句子里（「- 」开头）同样几个字不动')

// ---- c) 只有 read ----
const ro = mk(READ_ONLY)
r = await run(ro, L_TITLE); exp.fixed += 1
ok(r.wake.includes(`${BVT(3)}。` + READ_NOSEARCH_SENT + '\n') || r.wake.includes(`${BVT(3)}。` + READ_NOSEARCH_SENT), `c1) 只有 read：不提搜、不提画面（${digestLine(r.wake)}）`)
ok(!r.wake.includes('bili_search') && !r.wake.includes('frames') && !r.wake.includes('visual') && noHidden(r.wake), 'c2) 只有 read：没点名她看不到的')
r = await run(mk(READ_SEARCH), L_TITLE); exp.fixed += 1
ok(r.wake.includes(`${BVT(3)}。` + READ_SEARCH_SENT + '\n') && !r.wake.includes('画面'), 'c3) read + search：说搜，不说画面')

// ---- d) 没有 humanism ----
const nh = mk(NO_HUMANISM)
r = await run(nh, L_TITLE); exp.dropped += 1
const line = digestLine(r.wake)
ok(line === LEAD('3 条') + `${BVT(1)}、${BVT(2)}、${BVT(3)}。`, `d1) 读不了视频：整句去掉，标题那半行留着、开头照实换（${line}）`)
ok(noHidden(r.wake) && !r.wake.includes('想看哪条'), 'd2) 没有 humanism：不点名任何看视频的工具')
r = await run(nh, L_STALE); exp.dropped += 1
ok(r.wake.includes(`${BVT(2)}（还有 5 条是一周以前的，这里不列）。\n`) && noHidden(r.wake), 'd3) 没有 humanism、带「还有」：括号改、整句去')

// ---- e) 取不到 visible ----
const th = mk('throw')
r = await run(th, L_TITLE); exp.dropped += 1
const tline = digestLine(r.wake)
ok(tline === LEAD('3 条') + `${BVT(1)}、${BVT(2)}、${BVT(3)}。`, `e1) 取不到 visible：整句去掉，不原样漏出去，开头照实换（${tline}）`)
ok(r.wake.includes('这一轮没人找你，是定时叫的') && r.wake.includes('（这段是 dsh-fish 按条件拼的'), 'e2) 取不到 visible：fish:wake 别的改写和标签照旧')
ok(r.identity === IDENTITY, 'e3) 取不到 visible：身份段照旧不动（和以前一样早退）')

// ---- f) 上游改了字 ----
const CHANGED = L_TITLE.replace(OLD_TAIL, '想看哪条，用 bili_look 点开。')
r = await run(full, CHANGED); exp.missed += 1
ok(r.wake.includes('\n最近你自己又翻到了 3 条：《假标题1》') && r.wake.includes('想看哪条，用 bili_look 点开。'), 'f1) 认不出那一句：整行原样不动（开头也不换）')
r = await run(full, '今天天气不错。'); // 没有那一行：三个数都不动
ok(r.wake.includes('今天天气不错。'), 'f2) 没有那一行：照旧')
r = await run(full, null)
ok(r.wake === '', 'f3) 没叫醒（段是空的）：照旧是空的、不标')

// ---- g) 状态 ----
const wd = status().wakeDigest
ok(wd && wd.fixed === exp.fixed && wd.dropped === exp.dropped && wd.missed === exp.missed, `g1) status.wakeDigest 的三个数（${JSON.stringify(wd)}，应为 ${JSON.stringify(exp)}）`)

// ---- h) 她看得到 bili_watch 时（防着以后放回来）：her_recall 那句不改 ----
r = await run(mk([...FULL, 'bili_watch']), null)
ok(r.identity.includes(RECALL), 'h1) 看得到 bili_watch 时 her_recall 说明照旧')

for (const dispose of effects) if (typeof dispose === 'function') dispose()
process.exit()
