// 第 55 条：f4c/f4d：onebot 派发的那条（0.9.19、0.10.0 的写法）马上交给她，断言那一轮。
// 这份测试按「一条消息马上送成一轮」断言，所以桥旁边放 {"ms":0}，把防抖关掉（等于第 54 条及以前，逐字节一样）；防抖开着时的这些事另有测试。
import { writeFileSync as db55Write, statSync as db55Stat } from 'node:fs'
import { dirname as db55Dir, join as db55Join } from 'node:path'
{ const a = process.argv[2]; if (a) { let d; try { d = db55Stat(a).isDirectory() ? a : db55Dir(a) } catch { d = db55Dir(a) } try { db55Write(db55Join(d, 'local-bridge.debounce.json'), '{"ms":0}') } catch { /* 写不了就照缺省，测试会按设计失败 */ } } }
// 2026-11-12（桥第 40 条）：几样小的，全用假宿主测——
//   F4 未来 onebot 的群聊旁观（dispatchFollowup 第 5 个参数 { bystander: true }）：GROUP_PEEK_ON 关着就丢，计数 status.groups.bystanderDropped
//   F5 rc.2 的 subagent:identity：她工作区的 agent 在自己的作用域里登记同名、不必带、空字的一份（真宿主上另验过）
//   F7 Agent Teams：rc.2 只有 isEnabled / setEnabled 的 TeamService：对她回 false；setEnabled 跑的那一下给真值（开、关都记得下）
//   F8 FISH_TOOL_HIDDEN 多了 office_* 三样、user_terminal_* 两样
//   F10 seen.md 标题里转义的竖线
//   F14 头注释第 40 条、过时的注释
// 用法：node test-1112-misc.mjs <local-bridge 副本> <临时目录> [peek-on]
//   第三个参数 peek-on：桥旁边放 local-bridge.group-name.json {"peek": true}，旁观的照常送她（只跑 F4 那一段）
import { mkdirSync, writeFileSync, rmSync, readdirSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
const [pluginPath, tmp, mode] = process.argv.slice(2)
if (!pluginPath || !tmp) throw new Error('usage: node test-1112-misc.mjs <bridge copy> <tmp dir> [peek-on]')
const PEEK = mode === 'peek-on'
rmSync(tmp, { recursive: true, force: true })
const PDIR = dirname(pluginPath)
for (const f of readdirSync(PDIR)) if (f.startsWith('local-bridge.') && f !== 'local-bridge.mjs' && f !== 'local-bridge.debounce.json') rmSync(join(PDIR, f), { force: true })
if (PEEK) writeFileSync(join(PDIR, 'local-bridge.group-name.json'), JSON.stringify({ peek: true }))
process.on('exit', () => { try { rmSync(join(PDIR, 'local-bridge.group-name.json'), { force: true }) } catch { /* 尽力 */ } })
const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish'), FISH = join(FISHROOT, 'home')
const lib = join(DSH, 'profiles', 'desktop', 'node_modules', 'dsh-onebot-qq', 'lib')
mkdirSync(lib, { recursive: true }); mkdirSync(FISH, { recursive: true }); mkdirSync(join(DSH, 'media', 'onebot'), { recursive: true })
writeFileSync(join(lib, 'chat.js'), 'export function groupAllowed (gid, p) { return p.groupAllowFrom.includes(gid) }\n')
writeFileSync(join(lib, 'inbound.js'), 'export function normalizeOneBot11 () { return null }\n')
writeFileSync(join(lib, 'bridge.js'), [
  'export class ChatBridge {',
  "  constructor () { this.fellBack = []; this.deps = { policy: { groupPolicy: 'allowlist', groupAllowFrom: ['987654321'] }, connection: { selfId: '123456789' } } }",
  '  onSessionEvent () {} prefixTurn (c, t) { return t } steerMessage () { return false }',
  '  async processInbound () {}',
  '  async dispatchFollowup (c, t, r, n, o) { this.fellBack.push({ c, t, r, n, o }) }',
  '  async sendToChat () { return [1] }',
  "  async guardedConnectionCall (action) { if (action === 'get_group_msg_history') return { messages: [] }; return {} }",
  '}',
].join('\n'))
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
writeFileSync(join(DSH, 'media', 'onebot', 'chat-sessions.json'), '{}')
mkdirSync(join(DSH, 'bili-duty'), { recursive: true })
writeFileSync(join(DSH, 'bili-duty', 'seen.md'), [
  '## 看过的视频',
  '| 日期 | BV | 标题 | UP | 状态 |',
  '|---|---|---|---|---|',
  '| 2026-11-10 | BV1xx411c7mD | 前半 \\| 后半 | 某UP | 挑了 |',
  '| 2026-11-10 | BV1yy411c7mE | 普通的标题 | 另一个UP | 跳过 |',
  '',
].join('\n'))
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT
globalThis.setInterval = () => 0
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }
const src = readFileSync(pluginPath, 'utf8')

const HIDDEN_NEW = ['office_render', 'office_convert', 'office_recalculate', 'user_terminal_list', 'user_terminal_read']
const REGISTERED = ['read', 'im_send', 'bili_humanism_read', ...HIDDEN_NEW]
const denied = new Map()
const makeTools = (agent) => ({
  guard: () => () => {},
  restrict: ({ deny }) => { const s = denied.get(agent) ?? new Set(); for (const n of deny) { if (!REGISTERED.includes(n)) throw new Error('not registered ' + n); s.add(n) } denied.set(agent, s); return () => {} },
  view: (a) => { const d = denied.get(a) ?? new Set(); return { visible: new Map(REGISTERED.filter((n) => !d.has(n)).map((n) => [n, {}])), restrictableNames: new Set(REGISTERED) } },
  get: () => undefined,
  register: () => () => {},
})
const prompts = []
const sc = { prompt: async (req) => { prompts.push(req) } }

/** 装一份桥；teams 是给 inject(['agentTeams']) 的假服务（没有就不给） */
const boot = async (teams) => {
  const l = {}; const effects = []; let guardFn = null
  const ctx = {
    tools: { ...makeTools(null), guard: (fn) => { guardFn = fn; return () => {} }, view: (a) => makeTools(a).view(a) },
    get: (n) => (n === 'sessionController' ? sc : undefined),
    on: (ev, fn, opts) => { const arr = (l[ev] ??= []); if (opts?.prepend) arr.unshift(fn); else arr.push(fn) },
    effect: (fn) => effects.push(fn()),
    inject: (deps, cb) => { if (deps.includes('agentTeams') && teams !== undefined) cb({ agentTeams: teams, agents: { list: () => [] }, effect: (fn) => effects.push(fn()) }) },
    logger: { warn: () => {} },
  }
  const mod = await import(pathToFileURL(pluginPath).href + '?t=' + Date.now() + Math.random())
  mod.apply(ctx)
  await sleep(60)
  await (await import('./_lib/attach.mjs')).waitOnebotAttached() // 等桥真接上 onebot（慢的机器上固定睡几十毫秒不够；没有假 onebot 时马上返回）
  return { l, effects, guard: (exec) => guardFn(exec) }
}
const status = () => JSON.parse(readFileSync(join(PDIR, 'local-bridge.status.json'), 'utf8'))
const mk = (id, cwd, sp) => { const a = { session: { id, header: { cwd } } }; a.ctx = { tools: makeTools(a), on: () => {}, ...(sp ? { systemPrompt: sp } : {}) }; return a }

// ---- F4：群聊旁观 ----
const A = await boot(undefined)
const { ChatBridge } = await import(pathToFileURL(join(lib, 'bridge.js')).href)
const b = new ChatBridge(); b.onSessionEvent()
const main = mk('session-main', FISH)
A.l['agent/created'][0]({ agent: main })
await b.dispatchFollowup('group:987654321', '<group_recent>\n[12:00] 阿明：午饭吃啥\n</group_recent>', 'member', undefined, { bystander: true })
await sleep(20)
if (PEEK) {
  ok(prompts.length === 1 && prompts[0].content[0].text.includes('午饭吃啥') && b.fellBack.length === 0, 'f4p) 「热闹时瞄一眼」开着（GROUP_PEEK_ON）：旁观送来的照常交给她')
  ok(status().groups?.bystanderDropped === 0, 'f4p2) 没丢（bystanderDropped 0）')
  process.exit(process.exitCode ?? 0)
}
ok(prompts.length === 0 && b.fellBack.length === 0, 'f4) 旁观送来的（options.bystander）：不交给她，也不退回 onebot 自己的旧会话')
ok(status().groups?.bystanderDropped === 1, `f4b) status.groups.bystanderDropped 记了一次（${status().groups?.bystanderDropped}）`)
await b.dispatchFollowup('group:987654321', '@大肥鱼 在吗', 'member', '阿明')
await sleep(20)
ok(prompts.length === 1 && prompts[0].content[0].text.includes('在吗'), 'f4c) 没带第 5 个参数的（0.9.19、0.10.0 的派发）：照常交给她')
await b.dispatchFollowup('group:987654321', '@大肥鱼 又来', 'member', '阿明', { bystander: false })
await sleep(20)
ok(prompts.length === 2, 'f4d) bystander 不是 true：照常交给她')

// ---- F8：藏起来的工具 ----
const fishDenied = [...(denied.get(main) ?? [])]
ok(HIDDEN_NEW.every((n) => fishDenied.includes(n)), `f8) 她的会话里 deny 掉 office_* 和 user_terminal_*（${HIDDEN_NEW.filter((n) => fishDenied.includes(n)).length}/5）`)
const other = mk('session-other', join(tmp, 'elsewhere'))
A.l['agent/created'][0]({ agent: other })
ok(HIDDEN_NEW.every((n) => !(denied.get(other) ?? new Set()).has(n)), 'f8b) 别的工作区不动')
ok(HIDDEN_NEW.every((n) => typeof A.guard({ name: n, arguments: { input: 'C:/Users/x/.dsh-fish/events.jsonl' }, agent: main }) === 'string'), 'f8c) guard 也拦（她直接调会被拒）')
ok(typeof A.guard({ name: 'office_render', arguments: {}, agent: main }) === 'string' && A.guard({ name: 'office_render', arguments: {}, agent: other }) === undefined, 'f8d) 别的工作区的 office_render 照常')

// ---- F5：subagent:identity ----
const calls = []
const sp = { context: (c) => { calls.push(c); return () => {} }, getContextOrder: (n) => (n === 'SUBAGENT_DELEGATION' ? 120 : undefined) }
A.l['agent/created'][0]({ agent: mk('session-fish-2', FISH, sp) })
A.l['agent/created'][0]({ agent: mk('session-sub', join(FISH, 'her'), sp) })
A.l['agent/created'][0]({ agent: mk('session-cat', join(tmp, 'elsewhere'), sp) })
ok(calls.length === 2 && calls.every((c) => c.name === 'subagent:identity' && c.text === '' && c.order === 120 && c.required !== true && c.interpolate === false), `f5) 她工作区的 agent（连子目录里的）各登记一份同名、不必带、空字的 subagent:identity（${calls.length} 份）`)
const sp2 = { context: () => { throw new Error('boom') } }
let threw = false
try { A.l['agent/created'][0]({ agent: mk('session-fish-3', FISH, sp2) }) } catch { threw = true }
ok(!threw && String(status().subagentIdentity).startsWith('failed'), 'f5b) 登记出错不往外抛，状态里写明')
let threw2 = false
try { A.l['agent/created'][0]({ agent: mk('session-fish-4', FISH, { context: (c) => { calls.push(c) } }) }) } catch { threw2 = true }
ok(!threw2 && calls.at(-1)?.order === 120, 'f5c) 宿主没有 getContextOrder：序号用 120')
let threw3 = false
try { A.l['agent/created'][0]({ agent: mk('session-fish-5', FISH) }) } catch { threw3 = true }
ok(!threw3, 'f5d) agent 的作用域里没有 systemPrompt（假宿主、老宿主）：不出错')

// ---- F10：seen.md 里转义的竖线 ----
const asm = await A.l['system-prompt/assemble'][0](null, { agent: main }, async () => ({ sections: [], contexts: [], tools: [], variables: {} }))
const seen = asm.sections.find((s) => s.name === 'local-bridge:bili-scroll-seen')?.text ?? ''
ok(seen.includes('《前半 | 后半》· 某UP · BV1xx411c7mD · 它挑了') && !seen.includes('\\|'), 'f10) 标题里的 \\| 还原成 |，UP、状态两列没错位')
ok(seen.includes('《普通的标题》· 另一个UP · BV1yy411c7mE · 它跳过了'), 'f10b) 普通的行照旧')

// ---- F7：Agent Teams（rc.2 的形状：只有 isEnabled / setEnabled；setEnabled 拿 isEnabled 比较要不要记一笔）----
const mkTeams = (withTry) => {
  const t = {
    mode: new Map(), log: [],
    isEnabled (caller) { return this.mode.get(caller.session.id) === true },
    async setEnabled (agent, enabled, signal) {
      signal?.throwIfAborted?.()
      if (this.isEnabled(agent) !== enabled) { this.log.push(`${agent.session.id}:${enabled}`); this.mode.set(agent.session.id, enabled) }
      await Promise.resolve()
    },
  }
  if (withTry) t.tryMembership = function (agent) { return { role: 'lead', root: agent } }
  return t
}
const teams2 = mkTeams(false)
const origIs = teams2.isEnabled, origSet = teams2.setEnabled
const T = await boot(teams2)
const herT = mk('session-main', FISH)
const catT = mk('session-cat', join(tmp, 'elsewhere'))
ok(status().teams === 'isEnabled', `f7) rc.2 的形状（没有 tryMembership）：包 isEnabled（status.teams ${status().teams}）`)
await teams2.setEnabled(herT, true)
await teams2.setEnabled(catT, true)
ok(teams2.isEnabled(herT) === false && teams2.isEnabled(catT) === true, 'f7b) 团队模式开着：她工作区的 agent 拿到 false，别的会话照常 true')
ok(JSON.stringify(teams2.log) === JSON.stringify(['session-main:true', 'session-cat:true']), 'f7c) 兔在界面上打开她那条会话的团队模式：照样记一笔')
await teams2.setEnabled(herT, false)
ok(JSON.stringify(teams2.log) === JSON.stringify(['session-main:true', 'session-cat:true', 'session-main:false']) && teams2.mode.get('session-main') === false, 'f7d) 再关掉：也记得下（setEnabled 跑的那一下 isEnabled 给真值）')
ok(teams2.isEnabled(herT) === false, 'f7e) setEnabled 跑完以后：对她又是 false')
for (const dispose of T.effects) if (typeof dispose === 'function') dispose()
ok(teams2.isEnabled === origIs && teams2.setEnabled === origSet, 'f7f) 插件停用后 isEnabled、setEnabled 还原')
const teamsBoth = mkTeams(true)
await boot(teamsBoth)
ok(status().teams === 'isEnabled' && teamsBoth.tryMembership(herT)?.role === 'lead' && teamsBoth.isEnabled(herT) === false, 'f7g) 两样都有：只包 isEnabled，rc.1 的 tryMembership 不再包（第 47 条）')
const teamsNone = {}
await boot(teamsNone)
ok(Object.keys(teamsNone).length === 0, 'f7h) 两样都没有：什么都不做')

// ---- F14：注释 ----
ok(src.includes('textImageThreshold（onebot 0.9.19 默认 150 字，0.10.0 起 350）') && !src.includes('textImageThreshold（默认 150 字）'), 'f14) textImageThreshold 的注释改成 0.10.0 的默认值（头注释那半作废：公开版头注释是重写的）')
console.log('SKIP f14b) 「onebot 把 notice 整个丢了」「Agent Teams」的注释跟上了（作废：公开版的注释是重写的）')
process.exit(process.exitCode ?? 0)
