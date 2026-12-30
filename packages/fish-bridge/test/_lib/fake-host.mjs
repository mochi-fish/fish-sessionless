// 会停会起的假宿主：桥装在里面，宿主的会话记录、桥的状态文件过了「重启」都还在。号码、名字全是编的。
import * as AUD from '@mochi-fish/audience'
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { GROUP, GUEST, identity, MAIN_SESSION, mount, OWNER, scratch, sleep, until } from '../_harness.mjs'

const ID = await identity()
export const WAIT = 200 // 防抖的 maxMs，也是重启后等多久才补
export const root = scratch('host')

/** 假宿主：会话记录、排队、一轮的开头结尾都照 DSH 的样子写；她答什么由用例定。能崩、能好好退出、能再起来（第 71、72 条的测试共用）。telegram 是 fish-telegram 那头另外有的（拆条），store 是宿主的附件仓*/
export const world = async (name, { ms = 10, onebot = undefined, telegram = {}, store = undefined } = {}) => {
  const w = { tmp: join(root, name), events: [], queue: [], running: false, prompts: [], sources: [], sent: [], flushed: 0, n: 0, refuse: false }
  const fire = (type, data) => { w.events.push({ type, seq: w.events.length, time: Date.now(), data }); if (w.up) w.m.emit(type, data) }
  const splice = (data) => fire('agent/inbox/spliced', { target: 'next-turn', start: 0, ...data })
  const start = () => {
    const msg = w.queue.shift()
    w.running = true
    fire('turn/start', { turn: ++w.n })
    splice({ removedCount: 1, inserted: [] })
    fire('step/start', { turn: w.n, step: 1 })
    fire('user/message', msg)
  }
  w.say = (source, text) => { w.queue.push({ id: `msg-${w.events.length}`, role: 'user', content: [{ type: 'text', text }], source }); splice({ inserted: [w.queue.at(-1)] }); if (!w.running) start() }
  w.answer = (text = '好。') => fire('assistant/message', { turn: w.n, step: 1, message: { role: 'assistant', content: [{ type: 'text', text }] } })
  w.end = (reason = { kind: 'completed' }) => { w.running = false; fire('turn/end', { turn: w.n, reason }); if (w.queue.length > 0 && w.up) start() }
  w.finish = () => { w.answer(); w.end() }
  /** 她调 im_send：真的走桥的工具；hangAt 是第几段到了 QQ 却没有回音；signal 是宿主给的，停下这一轮时会响*/
  w.send = (chat, text, hangAt = Infinity, signal = undefined) => {
    const callId = `call-${w.events.length}`
    w.hangAt = w.sent.length + hangAt
    fire('assistant/message', { turn: w.n, step: 1, message: { role: 'assistant', content: [{ type: 'tool-call', id: callId, name: 'im_send', arguments: JSON.stringify({ chat, text }) }] } })
    fire('tool/call', { turn: w.n, step: 1, callId, name: 'im_send', arguments: JSON.stringify({ chat, text }) })
    w.call = callId
    return w.m.registered.get('im_send').execute({ chat, text }, { agent: w.m.mainAgent, callId, signal }).then((r) => {
      if (w.call === callId) { w.call = undefined; fire('tool/result', { turn: w.n, step: 1, message: { toolCallId: callId, isError: false, content: [{ type: 'text', text: r.message }] } }) }
      return r
    })
  }
  const deliver = async (chat, text) => { w.sent.push({ chat, text }); if (w.sent.length >= w.hangAt) await new Promise(() => {}); return [w.sent.length] }
  w.boot = async () => {
    w.m = await mount({
      tmp: w.tmp, identity: ID, onebot: onebot === undefined,
      beforeApply: (ctx) => {
        const { get, emit } = ctx
        const agent = () => w.m && Object.assign(w.m.mainAgent, { status: w.running ? 'running' : 'idle', inbox: { get nextTurn () { return w.queue }, nextStep: [], remove: (id) => { const i = w.queue.findIndex((x) => x.id === id); if (i >= 0) { w.queue.splice(i, 1); splice({ start: i, removedCount: 1, inserted: [], outcome: 'canceled' }) } return i >= 0 } } })
        const prompt = async (req) => {
          if (typeof w.refuse === 'function' ? w.refuse(req) : w.refuse) throw new Error('编的：宿主没收下') // 写成函数的，只有它认的那几条不收
          w.prompts.push(req)
          w.queue.push({ id: `msg-${w.events.length}`, role: 'user', content: req.content, source: { kind: 'user', rpcId: req.requestId } })
          splice({ inserted: [w.queue.at(-1)] })
          if (!w.running) start()
        }
        ctx.get = (n) => n === 'sessionController' ? { ...get(n), prompt, resolveAgent: async () => ({ agent: w.up ? agent() : undefined }) }
          : n === 'agents' ? { get: () => (w.up ? agent() : undefined) }
            : n === 'attachments' ? store
            : n === 'sessions' ? { flush: async (s) => { if (s?.id === MAIN_SESSION) { w.flushed += 1; w.pendingAtFlush = existsSync(w.pending) } } } : get(n)
        ctx.emit = (type, ...a) => { if (type === 'dsh-fish/source') w.sources.push(a[0]); return emit(type, ...a) }
      },
    })
    Object.assign(w.m.mainAgent.session, { snapshotEvents: () => [...w.events] })
    w.file = join(w.m.stateDir, 'local-bridge.handed.json')
    w.pending = join(w.m.stateDir, 'local-bridge.debounce-pending.json')
    w.mark = join(w.m.stateDir, 'local-bridge.owner-last.json')
    w.attachTelegram = () => { w.tg = w.m.listeners['mochi-fish/telegram'][0]({ messageKey: (chat, id) => `fixture:${chat}:${id}`, send: deliver, ...telegram }) }
    w.attachTelegram()
    const Bridge = await w.m.ChatBridge()
    await until(() => Bridge.prototype.dispatchFollowup.toString().includes('lbAdminRole'))
    const { OneBotConnection } = await import(pathToFileURL(join(w.m.onebotLib, 'connection.js')).href)
    if (onebot !== undefined) onebot.wire(w, Bridge, OneBotConnection) // 真的 onebot：怎么接由用例写
    else {
      w.qq = new Bridge({ admins: [OWNER], groups: [GROUP] })
      w.qq.sendToChat = deliver
      w.link = new OneBotConnection()
      w.link.onMessage = (ev) => { void w.qq.handleInbound(ev) }
    }
    if (!w.still) w.qq.onSessionEvent({}, {}) // 宿主的会话事件都经过 onebot，桥从这儿拿到它
    if (!w.offline) w.link.onFrame('{}')
    w.up = true
  }
  const down = (keep) => {
    const files = keep && readdirSync(w.m.stateDir).filter((f) => /handed|debounce|owner-last/.test(f)).map((f) => [join(w.m.stateDir, f), readFileSync(join(w.m.stateDir, f))])
    w.up = false
    w.m.unload()
    if (keep) { for (const f of [w.file, w.pending, w.mark]) rmSync(f, { force: true }); for (const [f, b] of files) writeFileSync(f, b) }
  }
  const cutCall = (code) => { if (w.call) { fire('tool/result', { turn: w.n, step: 1, message: { toolCallId: w.call, isError: true, content: [] }, error: { code } }); w.call = undefined } }
  /** 崩：桥来不及做任何事，进程里记着的也没了；宿主下次起来给断在半截的那一轮补个结尾*/
  w.crash = () => { down(true); globalThis[Symbol.for('local-bridge/debounce-done')]?.clear(); if (w.running) { cutCall('TOOL_OUTCOME_UNKNOWN'); w.end({ kind: 'interrupted' }) } }
  /** 好好退出：宿主先把排着的清掉、把这一轮停下，桥再卸*/
  w.quit = () => {
    if (w.queue.length > 0) splice({ removedCount: w.queue.splice(0).length, inserted: [], outcome: 'canceled' })
    if (w.running) { cutCall('ABORTED'); w.end({ kind: 'aborted', reason: { kind: 'disposed' } }) }
    down(false)
  }
  onebot?.install(join(w.tmp, 'dsh', 'profiles', 'desktop', 'node_modules', 'dsh-onebot-qq', 'lib'))
  await w.boot()
  writeFileSync(join(w.m.stateDir, 'local-bridge.debounce.json'), JSON.stringify({ ms, maxMs: WAIT }))
  /** 来一条，等防抖攒完、交到她会话里*/
  w.in = async (go) => { const n = w.prompts.length; await go(); if (ms <= 10) await until(() => w.prompts.length > n) }
  w.owner = (text) => w.in(() => w.qq.dispatchFollowup(`private:${OWNER}`, `10:00 某人（QQ ${OWNER}）私聊你，这条编号 1：\n　　${text}`, 'admin', '某人'))
  w.group = (text) => w.in(() => w.qq.dispatchFollowup(`group:${GROUP}`, `10:01 某人（QQ ${GUEST}）在群里 @ 你，这条编号 2：\n　　${text}`, 'member', '某人'))
  return w
}
export const read = (f) => (existsSync(f) ? readFileSync(f, 'utf8') : '')
export const textOf = (p) => p?.content?.[0]?.text ?? ''
export const seen = (p) => { const r = AUD.audienceOfMessage({ content: p?.content, source: { kind: 'user', rpcId: p?.requestId } }, { ownerChat: `qq:private:${OWNER}` }); return [r.kind, r.gate, r.address].join(' ') }
export const more = async (w, n, ms = 1500) => { await until(() => w.prompts.length >= n, ms); return w.prompts[n - 1] }
/** 等过该补的时候，看有没有多叫她*/
export const quiet = async (w, n) => { await sleep(WAIT * 2 + 400); return w.prompts.length === n }
