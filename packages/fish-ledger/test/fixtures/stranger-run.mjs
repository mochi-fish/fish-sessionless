// stranger.test.mjs 起的子进程：在一份假的 node_modules 里载入插件，跑一个「陪伴体自己的会话、群里来的一轮」，把看到的打成一行 JSON。
// 用法：node stranger-run.mjs <插件 index.mjs 的绝对路径> <她的会话 cwd>
// STRANGER_PLUGIN_CONFIG（JSON）给了就当插件配置（apply 的第二个参数）传进去（0.2.5）。
// STRANGER_ENTRIES（JSON 数组，每项是一条的 options）给了就有 loader，宿主的插件列表就是它；没给就读不到列表。
// 只在 FISH_LEDGER_TEST=1 时拿得到门的状态（测试钩子）；别的环境变量由父进程决定。
import { pathToFileURL } from 'node:url'
import { createMiniContext } from '../helpers/mini-cordis.mjs'

const [pluginPath, herCwd] = process.argv.slice(2)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let peekApi = null
// 心跳一分钟一次，等不起：记下来，后面自己敲一下
const beats = []
const every = globalThis.setInterval
globalThis.setInterval = (fn, ms, ...rest) => { if (ms === 60_000) beats.push(fn); return every(fn, ms, ...rest) }
globalThis[Symbol.for('fish-ledger/test')] = { peek(api) { peekApi = api } }

const toolsView = new Map(['her_recall', 'her_diary', 'web_fetch', 'read'].map((n) => [n, { name: n }]))
const log = []
const entries = process.env.STRANGER_ENTRIES && JSON.parse(process.env.STRANGER_ENTRIES).map((options) => ({ options }))
const ctx = createMiniContext({ toolsView, log, ...(entries && { services: { loader: { entries: () => entries.values() } } }) })
const mod = await import(pathToFileURL(pluginPath).href)
mod.apply(ctx, process.env.STRANGER_PLUGIN_CONFIG ? JSON.parse(process.env.STRANGER_PLUGIN_CONFIG) : undefined)

const t0 = Date.now()
while (Date.now() - t0 < 8000) {
  const st = peekApi?.status()
  if (st && st.audience?.version) break
  await sleep(20)
}

const session = { id: 'session-x', header: { cwd: herCwd } }
let seq = 0
const emit = (type, data) => ctx.emitSessionEvent(session, { type, seq: ++seq, time: Date.parse('2026-01-02T03:00:00.000Z') + seq * 1000, data })
const exec = (name, args) => ({ callId: `call-${++seq}`, name, arguments: args, agent: { session } })

emit('turn/start', { turn: 1 })
emit('user/message', {
  id: 'msg-group-1',
  content: [{ type: 'text', text: '（QQ 群 · qq:group:20000001）\n群里随口问一句' }],
  source: { kind: 'user', rpcId: 'sys-im-qq-1700000000001-1-m' },
})

const out = { pre: {}, postSame: {}, postText: {} }
const RAW = {
  her_recall: '- 2026-01-01｜群友说：本群公开讨论（ev_a）\n- 2026-01-01｜私下的一条（ev_b）',
  her_diary: '日记正文一段',
}
for (const [name, args] of [['her_recall', { query: '讨论' }], ['her_diary', { mode: 'list' }]]) {
  const e = exec(name, args)
  out.pre[name] = (await ctx.runPreExecute(e)).kind
  const content = [{ type: 'text', text: RAW[name] }]
  const post = await ctx.runPostExecute(e, { isError: false, content }, { kind: 'accept', content })
  out.postSame[name] = post?.kind === 'accept' && post.content?.[0]?.text === RAW[name]
  out.postText[name] = post?.content?.[0]?.text ?? null
}
for (const url of ['https://docs.example.invalid/a', 'http://127.0.0.1:1/x']) {
  out.pre['web_fetch ' + url] = (await ctx.runPreExecute(exec('web_fetch', { url }))).kind
}
emit('turn/end', { turn: 1, reason: { kind: 'completed' } })

await sleep(150)
// 父进程给了 STRANGER_WAIT_FILE 时（配了账本根的那几遍），等心跳文件出现再收（最多 6 秒）
if (process.env.STRANGER_WAIT_FILE) {
  const { existsSync } = await import('node:fs')
  const t1 = Date.now()
  while (!existsSync(process.env.STRANGER_WAIT_FILE) && Date.now() - t1 < 6000) await sleep(25)
  out.waitFile = existsSync(process.env.STRANGER_WAIT_FILE)
}
// 起来以后说的那几句（0.3.0）：账本那句每次都有，等到它
const t2 = Date.now()
while (!log.some((l) => l.text.includes('记账')) && Date.now() - t2 < 3000) await sleep(20)
out.firstLog = log.slice()
if (process.env.STRANGER_LATE_HOME) (await import('node:fs')).mkdirSync(process.env.STRANGER_LATE_HOME, { recursive: true })
for (const f of [...beats, ...beats]) f()
out.log = log
out.fishHome = peekApi?.fishHome?.() ?? null
const st = peekApi?.status() ?? null
out.status = st === null ? null : {
  state: st.state, mode: st.mode, source: st.source, root: st.root, identity: st.identity ?? null,
  audience: st.audience?.version ?? null, denied: st.denied, wouldDeny: st.wouldDeny,
  endogenousChecked: st.endogenous?.checked ?? null, urlResolve: st.urlResolve,
}
ctx.dispose()
process.stdout.write(JSON.stringify(out) + '\n', () => process.exit(0))
