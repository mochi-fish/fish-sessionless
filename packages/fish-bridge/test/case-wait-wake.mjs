// 桥第 69 条：她在 wait_agent 里等插话时，别处的消息排上了队就叫醒她。
// 用法：node case-wait-wake.mjs <local-bridge 副本> <临时目录>
//   只拿副本跑：开头删掉副本旁边的 local-bridge.*.json，跑的时候还往那里写。
// 全是假的：onebot 是写在临时目录里的假模块（照 case-im-send-errors.mjs 的搭法），宿主的 tools/execute 由这里照
// dsh-tools pipeline 的样子串起来（换 exec.signal、身体看 exec.signal），dsh-fish、Mem 都不接；不出网。看 PASS / FAIL 行；有失败退出码 1。
import { mkdirSync, writeFileSync, rmSync, readdirSync, readFileSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
const [pluginPath, tmpRoot] = process.argv.slice(2)
if (!pluginPath || !tmpRoot) throw new Error('usage: node case-wait-wake.mjs <bridge copy> <tmp dir>')
const LIVE = /[\\/]\.dsh[\\/]/i
for (const p of [pluginPath, tmpRoot]) if (LIVE.test(resolve(p))) throw new Error('只拿副本跑，不碰 ~/.dsh 下面的东西')
const realTimeout = globalThis.setTimeout
const realClear = globalThis.clearTimeout
globalThis.setTimeout = (fn, ms = 0, ...a) => realTimeout(fn, ms >= 1000 ? Math.max(1, ms / 200) : ms, ...a)
globalThis.setInterval = () => 0
const sleep = (ms) => new Promise((r) => realTimeout(r, ms))
let passN = 0; let failN = 0
const ok = (cond, msg) => { if (cond) passN += 1; else failN += 1; console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }
const J = JSON.stringify
const OWNER = '111111111' // test/_lib/identity.json 里主人的号（test-bridge-suite 经 FISH_IDENTITY_FILE 交给桥）
const GROUP = '987654321'
const OTHER = '222222222'

const src = readFileSync(pluginPath, 'utf8')
ok(src.includes("ctx.on('tools/execute'") && src.includes('const waitWakeQueued = '), 'w0) 副本是有第 69 条的桥')

// ---- 假 profile、假 onebot ----
const PDIR = dirname(pluginPath)
const clean = () => { for (const f of readdirSync(PDIR)) if (f.startsWith('local-bridge.') && f !== 'local-bridge.mjs') rmSync(join(PDIR, f), { recursive: true, force: true }) }
clean()
process.on('exit', () => { try { clean() } catch { /* 尽力 */ } })
writeFileSync(join(PDIR, 'local-bridge.debounce.json'), '{"ms":0}')
const tmp = join(tmpRoot, 'ww')
rmSync(tmp, { recursive: true, force: true })
const DSH = join(tmp, 'dsh'); const FISHROOT = join(tmp, 'fish'); const FISH = join(FISHROOT, 'home')
const MEDIA = join(DSH, 'media', 'onebot')
const lib = join(DSH, 'profiles', 'desktop', 'node_modules', 'dsh-onebot-qq', 'lib')
mkdirSync(lib, { recursive: true }); mkdirSync(FISH, { recursive: true }); mkdirSync(MEDIA, { recursive: true })
writeFileSync(join(lib, 'chat.js'), 'export function groupAllowed (gid, p) { return p.groupAllowFrom.includes(gid) }\n')
writeFileSync(join(lib, 'inbound.js'), 'export function normalizeOneBot11 () { return null }\n')
writeFileSync(join(lib, 'connection.js'), [
  'export class OneBotConnection {',
  '  constructor () { this.seen = [] }',
  "  onFrame (data) { const f = JSON.parse(String(data)); if (f.post_type === 'notice') return 'ignored'; this.seen.push(String(data)); return 'handled' }",
  '}',
].join('\n'))
writeFileSync(join(lib, 'bridge.js'), [
  'export class ChatBridge {',
  `  constructor () { this.sent = []; this.fellBack = []; this.deps = { policy: { groupPolicy: 'allowlist', groupAllowFrom: ['${GROUP}'] }, connection: { selfId: '123456789' } } }`,
  '  onSessionEvent () {} prefixTurn (c, t) { return t } steerMessage () { return false }',
  '  async processInbound () {}',
  '  async dispatchFollowup (c, t) { this.fellBack.push({ c, t }) }',
  '  async sendToChat (chatId, text) { this.sent.push({ chatId, text }); return [1] }',
  '  async buildBody (text) { return text }',
  "  async guardedConnectionCall (action) { if (action === 'get_group_msg_history') return { messages: [] }; return {} }",
  '}',
].join('\n'))
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
writeFileSync(join(MEDIA, 'chat-sessions.json'), JSON.stringify({ [`private:${OWNER}`]: 'x', [`group:${GROUP}`]: 'y', [`private:${OTHER}`]: 'z' }))
writeFileSync(join(DSH, 'profiles', 'desktop', 'cordis.patch.yml'), '- id: nowledge-mem\n  name: nowledge-mem-deepseek-harness\n  config:\n    recallOnPrompt: false\n    syncOnTurnEnd: false\n')
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT; process.env.DSH_MEME_HOME = tmp
process.env.HOME = tmp; process.env.USERPROFILE = tmp
delete process.env.FISH_LEDGER_DIR; delete process.env.FISH_LEDGER_CORE; delete process.env.FISH_LEDGER_TEST

// ---- 假宿主 ----
const l = {}
const prompts = []
const agents = new Map()
const tools = { guard: () => () => {}, restrict: () => () => {}, view: () => ({ visible: new Map(['im_send', 'qq_history', 'her_recall', 'wait_agent'].map((n) => [n, {}])), restrictableNames: new Set() }), get: () => undefined, register: () => () => {} }
const inner = { webServer: { register: () => () => {} }, effect: (fn) => fn(), get: () => undefined }
const ctx = {
  tools,
  get: (n) => n === 'agents' ? agents : (n === 'sessionController' ? { prompt: async (req) => { prompts.push(req) } } : undefined),
  on: (ev, fn, opts) => { const arr = (l[ev] ??= []); if (opts?.prepend) arr.unshift(fn); else arr.push(fn) },
  effect: (fn) => fn(), logger: { warn: () => {}, info: () => {} },
  inject: (deps, fn) => { if (deps.length === 1 && deps[0] === 'webServer') fn(inner) },
}
const mod = await import(pathToFileURL(pluginPath).href + '?t=' + Date.now())
mod.apply(ctx)
await sleep(80)
const { ChatBridge } = await import(pathToFileURL(join(lib, 'bridge.js')).href)
const b = new ChatBridge()
b.onSessionEvent()
const main = { session: { id: 'session-main', header: { cwd: FISH } } }
const helper = { session: { id: 'session-helper', header: { cwd: FISH } } }
main.ctx = { tools: { ...tools, register: () => {}, restrict: () => () => {} }, on: () => {} }
for (const fn of l['agent/created'] ?? []) fn({ agent: main })

ok((l['tools/execute'] ?? []).length >= 1, `w0b) 桥挂了 tools/execute（${(l['tools/execute'] ?? []).length} 个）`)

const ev = (type, data = {}, sid = 'session-main') => { for (const fn of l['session/event'] ?? []) fn({ id: sid }, { type, data, time: Date.now() }) }
const statusNow = () => { try { return JSON.parse(readFileSync(join(PDIR, 'local-bridge.status.json'), 'utf8')) } catch { return null } }

// 宿主的 tools/execute 瀑布：桥的监听者一个个包住，最里面是工具身体。身体照 dsh-tools 的 dispatchToolBody：看 exec.signal，被掐断时
// 回一个错误结果（不抛），throwOnAbort 时改成抛（看桥两种都接得住）
function execute(name, agent, body, callerSignal) {
  const exec = { name, agent, callId: 'c-' + Math.random().toString(36).slice(2), arguments: {}, signal: callerSignal ?? new AbortController().signal }
  const orig = exec.signal
  const listeners = l['tools/execute'] ?? []
  const run = (i) => (i < listeners.length ? listeners[i](exec, () => run(i + 1)) : body(exec))
  return { exec, orig, done: run(0) }
}
let bodyCalls = 0
const waitBody = (ms, { throwOnAbort = false } = {}) => (exec) => {
  bodyCalls += 1
  const signal = exec.signal
  return new Promise((res, rej) => {
    const t = realTimeout(() => { signal?.removeEventListener?.('abort', onAbort); res({ isError: false, value: { timedOut: true } }) }, ms)
    const onAbort = () => {
      realClear(t)
      if (throwOnAbort) rej(signal.reason)
      else res({ isError: true, error: { name: 'AbortError', code: 'TOOL_ABORTED', message: String(signal.reason?.message ?? signal.reason) } })
    }
    if (signal?.aborted) onAbort()
    else signal?.addEventListener?.('abort', onAbort, { once: true })
  })
}
const textOf = (r) => (Array.isArray(r?.content) ? r.content.map((c) => c?.text ?? '').join('') : '')
const WAKE = '这次等待提前结束了：别处来了新消息。'
const REFUSE = '现在不用等：别处有新消息排在这一轮后面'
const dispatch = (chat, text, role) => b.dispatchFollowup(chat, text, role, role === 'admin' ? '白兔' : '路人', {})

// ---- w1：别的工具原样过去 ----
{
  const marker = { isError: false, value: { ok: true } }
  const { done } = execute('im_send', main, async () => marker)
  ok((await done) === marker, 'w1) 别的工具：桥不碰，结果原样交回')
}

// ---- w2：她不忙、没有排着的：照常等满 ----
{
  bodyCalls = 0
  const { done, exec, orig } = execute('wait_agent', main, waitBody(60))
  const r = await done
  ok(r?.value?.timedOut === true && bodyCalls === 1, `w2) 没有排着的：照常等满（${J(r?.value)}）`)
  ok(exec.signal === orig, 'w2b) 等完以后 exec.signal 换回原来的')
}

// ---- w3：她自己的轮里在等，别人私聊来了一条（排到下一轮）：提前叫醒 ----
ev('turn/start')
{
  bodyCalls = 0
  const t0 = Date.now()
  const { done, exec, orig } = execute('wait_agent', main, waitBody(5000))
  await sleep(30)
  ok(exec.signal !== orig, 'w3a) 等着的时候 exec.signal 换成了桥能掐断的')
  const before = prompts.length
  await dispatch(`private:${OTHER}`, '在吗', 'member')
  const p = prompts[before]
  ok(p?.mode === 'queue', `w3b) 别人的私聊在她忙时排队（mode ${p?.mode}）`)
  const r = await done
  const took = Date.now() - t0
  ok(r?.isError === true && textOf(r).startsWith(WAKE), `w3c) 等待被提前结束，回她那句话（${textOf(r).slice(0, 20)}…）`)
  ok(took < 2000, `w3d) 没有等满 5 秒（${took}ms）`)
  ok(!textOf(r).includes(OTHER) && !textOf(r).includes('在吗'), 'w3e) 回她的话里不带别处消息的号和原话')
  ok(exec.signal === orig, 'w3f) 结束以后 exec.signal 换回原来的')
  await sleep(20)
  const s = statusNow()?.waitWake
  ok(s?.woke === 1 && s?.queued === 1, `w3g) status.waitWake 记上了（${J(s)}）`)
}

// ---- w4：同一轮里再等：直接回同一句、不进身体 ----
{
  bodyCalls = 0
  const { done } = execute('wait_agent', main, waitBody(5000))
  const r = await done
  ok(r?.isError === true && textOf(r).startsWith(REFUSE) && bodyCalls === 0, `w4) 还排着的时候再调：直接回「现在不用等」，不等（身体调了 ${bodyCalls} 次）`)
}

// ---- w5：帮手的会话里调 wait_agent：桥不碰（这一轮还排着也一样） ----
{
  bodyCalls = 0
  const { done, exec, orig } = execute('wait_agent', helper, waitBody(60))
  const r = await done
  ok(r?.value?.timedOut === true && bodyCalls === 1 && exec.signal === orig, 'w5) 帮手会话的 wait_agent：原样过去')
}

// ---- w6：这一轮结束、下一轮开始：排着的清零，照常等 ----
ev('turn/end', { reason: { kind: 'completed' } })
ev('turn/start')
{
  bodyCalls = 0
  const { done } = execute('wait_agent', main, waitBody(60))
  const r = await done
  ok(r?.value?.timedOut === true && bodyCalls === 1, 'w6) 下一轮里照常等满（排着的那几条已经在这一轮开头送进来了）')
}

// ---- w7：她自己的轮里在等，主人的私聊来了（插进这一轮）：桥不掐，叫醒她的是宿主 ----
{
  bodyCalls = 0
  const { done } = execute('wait_agent', main, waitBody(300))
  await sleep(30)
  const before = prompts.length
  await dispatch(`private:${OWNER}`, '我回来啦', 'admin')
  const p = prompts[before]
  ok(p?.mode === 'steer', `w7a) 主人的私聊插进她自己的那一轮（mode ${p?.mode}）`)
  const r = await done
  ok(r?.value?.timedOut === true, `w7b) 桥没有掐断这次等待（插话由宿主叫醒；这里假身体等满，${J(r?.value)}）`)
}

// ---- w8：轮和轮之间（她不忙）来的别人的消息：不算排队，下一轮里照常等 ----
ev('turn/end', { reason: { kind: 'completed' } })
{
  const q0 = statusNow()?.waitWake?.queued
  const before = prompts.length
  await dispatch(`private:${OTHER}`, '你好', 'member')
  ok(prompts[before]?.mode === 'queue', `w8a) 她不忙时送进去（mode ${prompts[before]?.mode}）`)
  await sleep(20)
  ok(statusNow()?.waitWake?.queued === q0, `w8b) 她不忙时来的不算「排在这一轮后面」（queued ${q0} → ${statusNow()?.waitWake?.queued}）`)
  ev('turn/start')
  bodyCalls = 0
  const { done } = execute('wait_agent', main, waitBody(60))
  const r = await done
  ok(r?.value?.timedOut === true && bodyCalls === 1, 'w8c) 这一轮里照常等')
}

// ---- w9：她自己停下（宿主的原信号被掐断）：交回宿主的结果，不换成桥那句 ----
{
  const caller = new AbortController()
  const { done } = execute('wait_agent', main, waitBody(5000), caller.signal)
  await sleep(30)
  caller.abort(new Error('user stopped'))
  const r = await done
  ok(r?.isError === true && r?.error?.code === 'TOOL_ABORTED' && !textOf(r).startsWith(WAKE), `w9) 原信号被掐断：交回宿主的结果（${J(r?.error)}）`)
}

// ---- w10：宿主的身体在被掐断时直接抛错：桥照样回那句话 ----
{
  const { done } = execute('wait_agent', main, waitBody(5000, { throwOnAbort: true }))
  await sleep(30)
  await dispatch(`private:${OTHER}`, '还在吗', 'member')
  let r = null; let threw = null
  try { r = await done } catch (err) { threw = err }
  ok(threw === null && r?.isError === true && textOf(r).startsWith(WAKE), `w10) 身体抛错也接住，回那句话（${threw ? 'threw ' + threw.message : textOf(r).slice(0, 12)}）`)
}

// ---- w11：主人的那一轮里在等，别人私聊来了：也叫醒；主人的第二句照旧插进来 ----
ev('turn/end', { reason: { kind: 'completed' } })
{
  const before = prompts.length
  await dispatch(`private:${OWNER}`, '早', 'admin')
  const p = prompts[before]
  ok(p?.mode === 'queue' && typeof p?.requestId === 'string', `w11a) 主人的私聊在她不忙时开一轮（mode ${p?.mode}）`)
  ev('turn/start')
  ev('user/message', { id: 'm1', role: 'user', content: p.content, source: { kind: 'user', rpcId: p.requestId } })
  const b2 = prompts.length
  await dispatch(`private:${OWNER}`, '在干嘛', 'admin')
  ok(prompts[b2]?.mode === 'steer', `w11b) 主人的第二句插进主人的那一轮（mode ${prompts[b2]?.mode}）`)
  const { done } = execute('wait_agent', main, waitBody(5000))
  await sleep(30)
  const b3 = prompts.length
  await dispatch(`private:${OTHER}`, '打扰一下', 'member')
  ok(prompts[b3]?.mode === 'queue', `w11c) 别人的私聊在主人的那一轮里排队（mode ${prompts[b3]?.mode}）`)
  const r = await done
  ok(r?.isError === true && textOf(r).startsWith(WAKE), 'w11d) 主人的那一轮里在等：也被叫醒')

  // 同一位客人的两条私聊先后排队。第一条开了新一轮，第二条仍在等时，第三条不能插队。
  await dispatch(`private:${OTHER}`, '第二句', 'member')
  const message = (req) => ({ role: 'user', content: req.content, source: { kind: 'user', rpcId: req.requestId } })
  main.inbox = { nextTurn: [message(prompts.at(-1))] }
  agents.set(main.session.id, main)
  ev('turn/end', { reason: { kind: 'completed' } })
  ev('turn/start')
  ev('user/message', { id: 'm2', ...message(prompts[b3]) })
  await dispatch(`private:${OTHER}`, '第三句', 'member')
  ok(prompts.at(-1).mode === 'queue', 'w11e) 同一个私聊还有一句在等，后来的接着排队')
  main.inbox.nextTurn = [message(p)]
  await dispatch(`private:${OTHER}`, '第四句', 'member')
  ok(prompts.at(-1).mode === 'steer', 'w11f) 只剩另一位的消息排队时，当前私聊照常插话')
}

await sleep(30)
const s = statusNow()?.waitWake
ok(s !== undefined && s.swapFailed === 0, `w12) status.waitWake 在、换信号没失败过（${J(s)}）`)
ok(b.fellBack.length === 0, `w13) 没有一条退回 onebot 原来的路（${b.fellBack.length}）`)
console.log(`\n${passN} passed, ${failN} failed`)
process.exit(failN === 0 ? 0 : 1)
