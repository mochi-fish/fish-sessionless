// 第 71 条：交给她了、还没答完，DSH 就关了（崩了，或者好好退出）。重启后接着答一次：还是原来那个人的话，不重说，不没完没了。
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import * as AUD from '@mochi-fish/audience'
import { done, GROUP, GUEST, identity, MAIN_SESSION, mount, ok, OWNER, scratch, sleep, until } from './_harness.mjs'

const ID = await identity()
const WAIT = 200 // 防抖的 maxMs，也是重启后等多久才补
const root = scratch('handed')

/** 假宿主：会话记录、排队、一轮的开头结尾都照 DSH 的样子写；她答什么由用例定*/
const world = async (name, { ms = 10 } = {}) => {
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
      tmp: w.tmp, identity: ID,
      beforeApply: (ctx) => {
        const { get, emit } = ctx
        const agent = () => w.m && Object.assign(w.m.mainAgent, { status: w.running ? 'running' : 'idle', inbox: { get nextTurn () { return w.queue }, nextStep: [], remove: (id) => { const i = w.queue.findIndex((x) => x.id === id); if (i >= 0) { w.queue.splice(i, 1); splice({ start: i, removedCount: 1, inserted: [], outcome: 'canceled' }) } return i >= 0 } } })
        const prompt = async (req) => {
          if (w.refuse) throw new Error('编的：宿主没收下')
          w.prompts.push(req)
          w.queue.push({ id: `msg-${w.events.length}`, role: 'user', content: req.content, source: { kind: 'user', rpcId: req.requestId } })
          splice({ inserted: [w.queue.at(-1)] })
          if (!w.running) start()
        }
        ctx.get = (n) => n === 'sessionController' ? { ...get(n), prompt, resolveAgent: async () => ({ agent: w.up ? agent() : undefined }) }
          : n === 'agents' ? { get: () => (w.up ? agent() : undefined) }
            : n === 'sessions' ? { flush: async (s) => { if (s?.id === MAIN_SESSION) { w.flushed += 1; w.pendingAtFlush = existsSync(w.pending) } } } : get(n)
        ctx.emit = (type, ...a) => { if (type === 'dsh-fish/source') w.sources.push(a[0]); return emit(type, ...a) }
      },
    })
    Object.assign(w.m.mainAgent.session, { snapshotEvents: () => [...w.events] })
    w.file = join(w.m.stateDir, 'local-bridge.handed.json')
    w.pending = join(w.m.stateDir, 'local-bridge.debounce-pending.json')
    w.attachTelegram = () => { w.tg = w.m.listeners['mochi-fish/telegram'][0]({ messageKey: (chat, id) => `fixture:${chat}:${id}`, send: deliver }) }
    w.attachTelegram()
    const Bridge = await w.m.ChatBridge()
    await until(() => Bridge.prototype.dispatchFollowup.toString().includes('lbAdminRole'))
    w.qq = new Bridge({ admins: [OWNER], groups: [GROUP] })
    w.qq.sendToChat = deliver
    w.qq.onSessionEvent() // 宿主的会话事件都经过 onebot，桥从这儿拿到它
    const { OneBotConnection } = await import(pathToFileURL(join(w.m.onebotLib, 'connection.js')).href)
    w.link = new OneBotConnection()
    if (!w.offline) w.link.onFrame('{}')
    w.up = true
  }
  const down = (keep) => {
    const files = keep && readdirSync(w.m.stateDir).filter((f) => /handed|debounce/.test(f)).map((f) => [join(w.m.stateDir, f), readFileSync(join(w.m.stateDir, f))])
    w.up = false
    w.m.unload()
    if (keep) { for (const f of [w.file, w.pending]) rmSync(f, { force: true }); for (const [f, b] of files) writeFileSync(f, b) }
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
  await w.boot()
  writeFileSync(join(w.m.stateDir, 'local-bridge.debounce.json'), JSON.stringify({ ms, maxMs: WAIT }))
  /** 来一条，等防抖攒完、交到她会话里*/
  w.in = async (go) => { const n = w.prompts.length; await go(); if (ms <= 10) await until(() => w.prompts.length > n) }
  w.owner = (text) => w.in(() => w.qq.dispatchFollowup(`private:${OWNER}`, `10:00 某人（QQ ${OWNER}）私聊你，这条编号 1：\n　　${text}`, 'admin', '某人'))
  w.group = (text) => w.in(() => w.qq.dispatchFollowup(`group:${GROUP}`, `10:01 某人（QQ ${GUEST}）在群里 @ 你，这条编号 2：\n　　${text}`, 'member', '某人'))
  return w
}
const read = (f) => (existsSync(f) ? readFileSync(f, 'utf8') : '')
const textOf = (p) => p?.content?.[0]?.text ?? ''
const seen = (p) => { const r = AUD.audienceOfMessage({ content: p?.content, source: { kind: 'user', rpcId: p?.requestId } }, { ownerChat: `qq:private:${OWNER}` }); return [r.kind, r.gate, r.address].join(' ') }
const more = async (w, n, ms = 1500) => { await until(() => w.prompts.length >= n, ms); return w.prompts[n - 1] }
/** 等过该补的时候，看有没有多叫她*/
const quiet = async (w, n) => { await sleep(WAIT * 2 + 400); return w.prompts.length === n }

for (const how of ['crash', 'quit']) {
  const w = await world(`cut-${how}`)
  await w.owner('明天记得叫我')
  const [first] = w.prompts
  const kept = read(w.file)
  ok(!kept.includes('明天') && !kept.includes(OWNER) && kept.includes(first.requestId), `h1 ${how}：盘上只多了桥自己的消息编号，没有正文和号码`)
  ok(w.flushed === 1, `h2 ${how}：等宿主把这一条写下去了才算交到`)
  w[how]()
  await w.boot()
  const again = await more(w, 2)
  ok(/还没答完就断了，现在接着答/.test(textOf(again)) && !textOf(again).includes('明天'), `h3 ${how}：重启后没有人再开口，也叫她接着答`)
  ok(seen(again) === seen(first) && seen(first) === `owner a qq:private:${OWNER}`, `h4 ${how}：还算主人说的，还是那个聊天（${seen(again)}）`)
  w.finish()
  ok(await quiet(w, 2) && !existsSync(w.file), `h5 ${how}：答完就划掉，只叫一次`)
}

{
  const w = await world('queued')
  await w.owner('先帮我查一下')
  await w.group('群里问的这句她还没看到')
  const asked = w.prompts.slice()
  ok(asked.length === 2 && w.n === 1, 'q0 群友那句排在下一轮')
  w.quit()
  await w.boot()
  const a = await more(w, 3)
  ok(seen(a) === seen(asked[0]) && !textOf(a).includes('群里问的'), 'q1 先接着答主人那条，不夹群里的')
  await sleep(50)
  ok(w.prompts.length === 3, 'q2 一个聊天一轮，前一轮没完不叫下一个')
  w.finish()
  const b = await more(w, 4, 3000)
  ok(textOf(b).includes('群里问的这句她还没看到') && /重启之前收到的/.test(textOf(b)), 'q3 宿主退出时清掉的那条，原文整个再给一次')
  ok(seen(b) === seen(asked[1]) && seen(b) === `group m qq:group:${GROUP}`, `q4 还算群友说的（${seen(b)}）`)
  w.finish()
  ok(await quiet(w, 4), 'q5 两条都答完，不再叫')
}
{
  const w = await world('queued-crash')
  await w.owner('先帮我查一下')
  await w.group('崩之前排着的')
  w.crash()
  await w.boot()
  await more(w, 3)
  w.finish()
  await more(w, 4, 3000)
  w.finish()
  ok(await quiet(w, 4) && w.n === 3 && w.queue.length === 0, `q6 崩的时候还排着的那条不会给两遍（一共 ${w.n} 轮）`)
}

{
  const w = await world('telegram')
  await w.in(() => w.tg.receive('看看这个', null, null, { id: 11, original: '看看这个', foreign: true }))
  await w.in(() => w.tg.receive('群里喊你', null, { chat: '-10000002:8', speakerId: 'telegram:31', speakerName: '阿某' }, { id: 12, original: '群里喊你' }))
  await w.tg.receiveGuest('访客问一句', '32', '某客', { id: 13, original: '访客问一句' })
  const asked = w.prompts.slice()
  const said = w.sources.slice()
  w.crash()
  await w.boot()
  const got = []
  for (let i = 0; i < 3; i++) { got.push(await more(w, 4 + i, 3000)); w.finish() }
  ok(got.every((p, i) => seen(p) === seen(asked[i])), `t1 主人私聊（带着别人的话）、群、访客，各自还是原来的人（${got.map(seen).join('；')}）`)
  const src = w.sources.slice(3)
  ok(src.length === 3 && src.every((s, i) => s.rpcId === got[i]?.requestId && s.scene === said[i].scene && s.owner === said[i].owner && s.guest === said[i].guest), 't2 报给 dsh-fish 的主人、来客也和原来一样')
  ok(src[0]?.machine === true && !src[1]?.machine && !src[2]?.machine, 't3 只有桥写的那句提醒不记成主人说的；别人的那几轮不带这个记号')
  ok(got[1] && textOf(got[1]).includes('群里喊你') && textOf(got[2]).includes('访客问一句'), 't4 没到她眼前的，原文再给一次')
  ok(await quiet(w, 6) && !existsSync(w.file), 't5 不再叫')
}

for (const [name, what, act] of [
  ['resumed', 'DSH 自己接着跑完了', (w) => { w.say({ kind: 'session-auto-resume' }, 'continue'); w.finish() }],
  ['asked-again', '他又说了一句、她答了', async (w) => { await w.owner('还在吗'); w.finish() }],
  ['answered', '别的一轮里她已经往那儿发过了', async (w) => { w.say({ kind: 'user', clientTimeZone: 'UTC' }, '刚才 QQ 那条回了吗'); await w.send(`qq:private:${OWNER}`, '在呢'); w.finish() }],
]) {
  const w = await world(name)
  await w.owner('在吗')
  w.crash()
  await w.boot()
  await act(w)
  const n = w.prompts.length
  ok(await quiet(w, n) && !existsSync(w.file), `n1 ${what}：不再叫她`)
}
{
  const w = await world('elsewhere')
  await w.owner('在吗')
  w.crash()
  await w.boot()
  await w.group('群里另一件事')
  w.finish()
  ok(/接着答/.test(textOf(await more(w, 3, 3000))), 'n2 只是别的聊天说了话：主人那条照样接着答')
}
{
  const w = await world('send-failed')
  await w.owner('在吗')
  w.crash()
  await w.boot()
  w.qq.sendToChat = async () => { throw new Error('QQ 还没连上，过一会儿再发') }
  w.say({ kind: 'user', clientTimeZone: 'UTC' }, '刚才 QQ 那条回了吗')
  await w.send(`qq:private:${OWNER}`, '在呢')
  w.finish()
  ok(/接着答/.test(textOf(await more(w, 2, 3000))), 'n2a 别的一轮里往那儿发过、没发出去：不算答过')
}
{
  const w = await world('busy')
  await w.owner('在吗')
  w.crash()
  await w.boot()
  w.say({ kind: 'user', clientTimeZone: 'UTC' }, '桌面上的话')
  ok(await quiet(w, 1), 'n3 她在忙：先不叫')
  w.finish()
  ok(/接着答/.test(textOf(await more(w, 2, 3000))), 'n4 忙完了再叫')
}
{
  const w = await world('said')
  await w.owner('在吗')
  w.finish()
  ok(!existsSync(w.file), 'n5 好好答完的不留记号')
  await w.owner('嗯')
  w.answer()
  w.crash()
  await w.boot()
  ok(await quiet(w, 2) && !existsSync(w.file), 'n6 最后一句都说完了、只差收尾：不再叫')
}
{
  const w = await world('stopped')
  await w.owner('在吗')
  w.end({ kind: 'aborted', reason: { kind: 'user' } })
  w.crash()
  await w.boot()
  ok(await quiet(w, 1), 'n7 主人自己按停的：重启后不翻出来')
}
{
  const w = await world('desk')
  w.say({ kind: 'user', clientTimeZone: 'UTC' }, '桌面上打的字')
  w.crash()
  await w.boot()
  ok(!existsSync(w.file) && await quiet(w, 0), 'n8 桌面上打的字不归桥管')
}
{
  const w = await world('reload')
  await w.owner('在吗')
  w.m.unload()
  await w.boot()
  ok(await quiet(w, 1), 'n9 她正答着，桥自己被重新载入：不插一脚')
  w.finish()
  ok(await quiet(w, 1) && !existsSync(w.file), 'n10 她答完了：不再叫')
}

const three = '第一句先说。\n第二句接着。\n第三句说完。'
{
  const w = await world('part-crash')
  await w.owner('讲讲')
  void w.send(`qq:private:${OWNER}`, three, 2)
  await until(() => w.sent.length === 2, 5000)
  ok(!read(w.file).includes('第一句'), 'p0 只记发了几段，不记说了什么')
  w.crash()
  await w.boot()
  const t = textOf(await more(w, 2))
  ok(t.includes('已经发出去的：「第一句先说。」。') && t.includes('「第二句接着。」不知道到没到') && t.includes('后面的 1 条没发出去'), `p1 崩之前发了几段照实说（${t.split('\n').slice(2).join(' / ')}）`)
}
{
  const w = await world('part-quit')
  await w.owner('讲讲')
  const sending = w.send(`qq:private:${OWNER}`, three)
  await until(() => w.sent.length === 1, 5000)
  w.quit()
  await sending
  await w.boot()
  const t = textOf(await more(w, 2))
  ok(w.sent.length === 3 && t.includes('「第一句先说。」「第二句接着。」「第三句说完。」') && !t.includes('不知道到没到') && t.includes('什么都不用发'), 'p2 退出的那几秒里剩下几段也发完了：说全都发了，宿主写着 aborted 也不当没发')
}
{
  const w = await world('part-quit-stopped')
  const turn = new AbortController()
  await w.owner('讲讲')
  const sending = w.send(`qq:private:${OWNER}`, three, Infinity, turn.signal).catch((err) => err)
  await until(() => w.sent.length === 1, 5000)
  turn.abort()
  w.quit()
  await sending
  await w.boot()
  const t = textOf(await more(w, 2))
  ok(w.sent.length === 1 && t.includes('已经发出去的：「第一句先说。」。') && t.includes('后面的 2 条没发出去，从「第二句接着。」开始。') && !t.includes('不知道到没到'), `p2a 退出时宿主把这一轮停下了：剩下的不赶着发，重启后说得清从哪一句接（${t.split('\n').slice(2).join(' / ')}）`)
}

{
  const w = await world('part-twice')
  await w.owner('讲讲')
  void w.send(`qq:private:${OWNER}`, three, 2)
  await until(() => w.sent.length === 2, 5000)
  w.crash()
  await w.boot()
  await more(w, 2)
  void w.send(`qq:private:${OWNER}`, '换个说法接着讲。\n讲完了。', 2)
  await until(() => w.sent.length === 4, 5000)
  w.crash()
  await w.boot()
  const t = textOf(await more(w, 3))
  ok(t.includes('已经发出去的：「第一句先说。」「换个说法接着讲。」。'), 'p3 接着答时又断了：两回发出去的都说')
}

for (const [name, what, off, on] of [
  ['qq-offline', 'QQ', () => {}, (w) => w.link.onFrame('{}')],
  ['qq-dropped', 'QQ', (w) => { w.link.onFrame('{}'); w.link.connected = false }, (w) => { w.link.connected = true }],
  ['tg-gone', 'Telegram', (w) => w.tg.close(), (w) => w.attachTelegram()],
]) {
  const w = await world(name)
  await (what === 'QQ' ? w.owner('在吗') : w.in(() => w.tg.receive('在吗', null, null, { id: 11, original: '在吗' })))
  w.crash()
  w.offline = true
  await w.boot()
  off(w)
  ok(await quiet(w, 1) && existsSync(w.file), `l1 起来以后 ${what} 还没连上：答了也发不出去，先不叫`)
  on(w)
  ok(/接着答/.test(textOf(await more(w, 2, 3000))), `l2 ${what} 连上了：接着答`)
}
{
  const w = await world('offline-queued')
  await w.owner('在吗')
  await w.group('排着的一句')
  w.crash()
  w.offline = true
  await w.boot()
  await quiet(w, 2)
  await w.in(() => w.tg.receive('先说这个', null, null, { id: 11, original: '先说这个' }))
  w.finish()
  ok(w.n === 2, 'l2a QQ 没连上时，宿主那里还排着的 QQ 消息也不会跟着别处的话先给她')
  w.link.onFrame('{}')
  await more(w, 4, 3000)
  w.finish()
  ok(textOf(await more(w, 5, 3000)).includes('排着的一句'), 'l2b 连上了：两个聊天都接着答')
}
{
  const w = await world('muted')
  await w.group('群里喊你')
  w.crash()
  writeFileSync(join(w.m.stateDir, 'local-bridge.group-switch.json'), JSON.stringify({ modes: { [GROUP]: 'off' } }))
  await w.boot()
  ok(await quiet(w, 1) && !existsSync(w.file), 'l3 这个群她已经关了：不再拿群里的话叫她')
}
{
  const w = await world('days-ago')
  await w.owner('在吗')
  await w.group('群里喊你')
  const old = new Date(Date.now() - 3 * 86_400_000)
  const aged = (s) => s.replace(/(sys-im-qq-)\d+/g, `$1${old.getTime()}`)
  w.crash()
  w.events.splice(0, Infinity, ...JSON.parse(aged(JSON.stringify(w.events))))
  writeFileSync(w.file, aged(readFileSync(w.file, 'utf8')))
  await w.boot()
  const day = `${old.getMonth() + 1} 月 ${old.getDate()} 日 `
  const a = textOf(await more(w, 2 + 1))
  w.finish()
  const b = textOf(await more(w, 4, 3000))
  ok(a.includes(`上面 ${day}`) && b.includes(`第 1 条（${day}`), 'l4 关了几天才再开：说清是哪天来的')
}
{
  const w = await world('guest-note')
  await w.tg.receiveGuest('访客问一句', '32', '某客', { id: 13, original: '访客问一句' })
  w.crash()
  await w.boot()
  await more(w, 2)
  ok(w.sources[1]?.guest === true && w.sources[1].scene === 'private' && !w.sources[1].speakerId, 't6 桥写的提醒还算来客那一轮，但不报成来客说的原话')
}

{
  const w = await world('again-and-again')
  await w.owner('这句害她崩')
  for (let i = 0; i < 4; i++) { w.crash(); await w.boot(); await until(() => w.prompts.length >= i + 2, 1200) }
  ok(w.prompts.length === 3 && !existsSync(w.file), `r1 接着答的那一轮又崩：最多再叫两次（一共 ${w.prompts.length} 次）`)
}
{
  const w = await world('bad-tries')
  await w.owner('在吗')
  w.crash()
  writeFileSync(w.file, read(w.file).replace('"tries":0', '"tries":"x"'))
  await w.boot()
  ok(await quiet(w, 1), 'r2 记的次数坏了：不叫，免得没完没了')
}
{
  const w = await world('batch', { ms: 60 })
  await w.owner('攒着的一句')
  const held = readFileSync(w.pending)
  await more(w, 1)
  await until(() => !existsSync(w.pending))
  ok(w.pendingAtFlush === true, 'b0 宿主写下去以前，待送文件里还留着')
  writeFileSync(w.pending, held) // 宿主收下了，断电时桥还没来得及从待送文件里划掉
  w.crash()
  await w.boot()
  const p = await more(w, 2)
  w.finish()
  ok(await quiet(w, 2) && /接着答/.test(textOf(p)), `b1 宿主已经收下的那一批不再补送一遍（一共 ${w.prompts.length} 次）`)
}
{
  const w = await world('refused', { ms: 60 })
  await w.owner('没交进去的一句')
  const held = readFileSync(w.pending)
  await more(w, 1)
  writeFileSync(w.pending, held)
  w.crash()
  w.events.length = 0 // 宿主那边没留下
  await w.boot()
  const p = await more(w, 2)
  w.finish()
  ok(textOf(p).includes('没交进去的一句') && await quiet(w, 2), `b2 宿主没收下过的：照旧由待送文件补，只补一次（一共 ${w.prompts.length} 次）`)
}

done(root)
