// 第 72 条，接真的 onebot：真的 ChatBridge（入站管道、归一化、去重、下图、引用）、真的 OneBotConnection（发动作、等回音、认错误码），只有 WebSocket 那头是编的。
// DSH 没开着的时候主人私聊里说的，起来以后从 QQ 的记录里补上；三个版本的 onebot 都要过。
// 用法：ONEBOT_LIB=<onebot 的 lib 目录> node case-missed.mjs <桥副本> <临时目录>
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { need } from './_lib/upstream.mjs'

const [pluginPath, tmp] = process.argv.slice(2)
if (!pluginPath || !tmp) throw new Error('usage: node case-missed.mjs <bridge copy> <tmp dir>')
process.env.FISH_BRIDGE_FILE = resolve(pluginPath)
// onebot 的 bridge.js 还要宿主的几个包，装不到：这里用不着它们做事，给个空壳
const HOST = `data:text/javascript,${encodeURIComponent('export class Context {}; export const [createUserMessage, SessionId, installModelSelection, defineTool] = [0, 0, 0, 0].map(() => (x) => x)')}`
registerHooks({ resolve: (name, context, next) => (name.startsWith('@deepseek-ai/') ? { url: HOST, shortCircuit: true } : next(name, context)) })
const LIB = pathToFileURL(need('ONEBOT_LIB')).href
const { more, quiet, read, root, seen, textOf, world } = await import('./_lib/fake-host.mjs')
const { done, GUEST, ok, OWNER, SELF, sleep, until } = await import('./_harness.mjs')
const { MediaStore } = await import(`${LIB}/media.js`)

const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(64, 9)])
const now = () => Math.floor(Date.now() / 1000)
let ids = 700
const says = (who, segs, t = now()) => ({
  self_id: Number(SELF), user_id: Number(who), time: t, message_id: ++ids, message_type: 'private', sender: { user_id: Number(who), nickname: '某人' },
  message: typeof segs === 'string' ? [{ type: 'text', data: { text: segs } }] : segs, raw_message: typeof segs === 'string' ? segs : '', post_type: 'message',
})
const onebot = {
  install: (lib) => {
    mkdirSync(lib, { recursive: true })
    writeFileSync(join(lib, '..', 'package.json'), '{"type":"module"}')
    for (const f of ['bridge', 'chat', 'inbound', 'cq', 'media', 'connection']) writeFileSync(join(lib, `${f}.js`), `export * from '${LIB}/${f}.js'\n`)
  },
  wire: (w, Bridge, OneBotConnection) => {
    w.history ??= []
    w.asked ??= 0
    const conn = new OneBotConnection({ callTimeoutMs: 400 })
    conn.log = () => {}
    conn.connectedFlag = true
    const sent = ({ message }) => { const ev = says(SELF, message); w.history.push(ev); w.sent.push(ev); return { message_id: ev.message_id } }
    const data = { get_friend_msg_history: ({ count }) => { w.asked += 1; return { messages: w.history.slice(-count) } }, get_msg: ({ message_id: id }) => w.history.find((x) => x.message_id === id) ?? {}, send_private_msg: sent, send_msg: sent }
    conn.socket = {
      readyState: 1,
      send: (raw) => {
        const { action, params, echo } = JSON.parse(raw)
        const r = action in data && !(w.without ?? []).includes(action) ? { status: 'ok', retcode: 0, data: data[action](params) } : { status: 'failed', retcode: 1404, wording: `不支持的 Api ${action}` }
        queueMicrotask(() => conn.onFrame(Buffer.from(JSON.stringify({ ...r, echo }))))
      },
    }
    const mediaDir = join(w.tmp, 'dsh', 'media', 'onebot')
    const store = new MediaStore(mediaDir, 6, 2048, { maxBytes: 1 << 20, allowPrivateHosts: true })
    const [fetchNow, slow] = [store.resolve.bind(store), w.slow]
    store.resolve = async (...a) => { await slow; return fetchNow(...a) }
    w.qq = new Bridge({
      ctx: { on: () => () => {} }, connection: conn, log: () => {}, dshHome: join(w.tmp, 'dsh'),
      policy: { dmPolicy: 'allowlist', groupPolicy: 'allowlist', allowFrom: [OWNER, GUEST], groupAllowFrom: [], adminUsers: [OWNER], allowAllUsers: false },
      media: store,
      config: { ignoreSelf: true, requireMention: true, botQQ: SELF, mediaDir, rateLimitPerMinute: 30, promptStyle: 'plain', dedupWindowSeconds: 300, inboxQueueEnabled: w.queued > 0, inboxQueueDelayMs: w.queued, sensitivePatterns: [] },
    })
    conn.selfId = SELF
    conn.onMessage = (ev) => { void w.qq.handleInbound(ev) }
    conn.onMeta = () => {}
    w.link = conn
    w.live = (segs, who = OWNER) => { const ev = says(who, segs); w.history.push(ev); conn.onFrame(Buffer.from(JSON.stringify(ev))); return ev }
    w.away = (segs, t, who = OWNER) => { const ev = says(who, segs, t); w.history.push(ev); return ev }
  },
}
const next = async (w, n) => textOf(await more(w, n, 4000))
const count = (w, s) => w.prompts.filter((p) => textOf(p).includes(s)).length

{
  const w = await world('real-outbox', { onebot })
  w.live('断线前的一句')
  await next(w, 1)
  // connected 还没变，写入前 socket 已经关了。让真实的 OneBotConnection 报错。
  w.link.socket.readyState = 3
  const a = await w.send(`qq:private:${OWNER}`, '连上再说')
  w.link.setConnected(false)
  const b = await w.send(`private:${OWNER}`, '连上再说')
  w.finish()
  ok(a.queued && b.queued && !a.ok && !a.said && w.sent.length === 0, '写入前断线和已知离线都只记待发')
  w.link.socket.readyState = 1
  w.link.setConnected(true)
  await until(() => w.sent.length === 1)
  w.link.setConnected(false)
  w.link.setConnected(true)
  ok(await quiet(w, 1) && w.sent.length === 1 && w.sent[0].message[0].data.text === '连上再说' && count(w, '断线前的一句') === 1, '恢复后真正写一次，来信也只交给会话一次')
  w.crash()
}

{
  const w = await world('real', { onebot })
  const before = w.live('关之前说的')
  await next(w, 1)
  await w.send(`qq:private:${OWNER}`, '知道了')
  w.finish()
  await until(() => JSON.parse(read(w.mark)).open.length === 0)
  w.crash()
  await sleep(1100)
  w.away('药吃了')
  const pic = w.away([{ type: 'reply', data: { id: String(before.message_id) } }, { type: 'text', data: { text: '就是这张' } }, { type: 'image', data: { file: `base64://${PNG.toString('base64')}` } }])
  w.away('/status')
  w.away('来客说的', now(), GUEST)
  w.still = true // 刚打开，没有会话事件：桥靠递一个空事件拿到 onebot 的实例
  await w.boot()
  const t = await next(w, 2)
  ok(t.includes('这 2 条是 DSH 没开着的时候发来的') && t.includes('药吃了') && t.includes('就是这张') && [`这条编号 ${pic.message_id}：`, `mid="${pic.message_id}"`].some((x) => t.includes(x)), 'r1 真的入站管道：两条合成一轮')
  ok(t.includes('关之前说的') && t.indexOf('药吃了') < t.indexOf('关之前说的') && /\[图片:media_/.test(t), `r2 引用照旧展开，图照旧有记号（${(t.match(/\[图片[^\]]*\]/) ?? [''])[0].replace(/[^:\]]*\//, '…/')}）`)
  ok(seen(w.prompts[1]) === `owner a qq:private:${OWNER}` && t.includes('另有 1 条是给 QQ 插件的斜杠命令') && !t.includes('来客说的'), 'r3 还算主人说的；命令没执行；来客的不补')
  w.finish()
  ok(await quiet(w, 2), 'r4 只给一次')
  w.link.onFrame(Buffer.from(JSON.stringify(pic)))
  ok(await quiet(w, 2), 'r5 那头这时候才把它报上来：不再给一遍')
  w.crash()
  await w.boot()
  ok(await quiet(w, 2), 'r6 再重启也不再给')
}
{
  const w = await world('real-404', { onebot })
  w.crash()
  await sleep(1100)
  w.away('翻不到的')
  w.without = ['get_friend_msg_history']
  await w.boot()
  await until(() => JSON.parse(readFileSync(w.m.statusFile, 'utf8')).missed.state === 'unsupported')
  w.live('现在说的')
  const t = await next(w, 1)
  ok(t.includes('现在说的') && !t.includes('翻不到的'), 'r7 那头没有翻私聊记录的接口：不补，当场来的照常')
}
{
  const w = await world('real-queue', { onebot })
  w.queued = 50
  w.crash()
  await w.boot()
  w.live('合在一起的上半句')
  w.live('下半句')
  const t = await next(w, 1)
  ok(t.includes('上半句下半句') && t.split('上半句').length === 2, 'r8 onebot 开着连发合并：两条并成一条收到，前半句不当成落下的再补一遍')
  w.finish()
  w.crash()
  await w.boot()
  ok(await quiet(w, 1) && count(w, '上半句') === 1, 'r9 被并进去的那条不当成落下的')
}

// 图要下一阵子、onebot 还在攒的时候断电：当时没走完的那条，再起来得补得回来
const comes = (w, segs, t) => { const ev = says(OWNER, segs, t); w.history.push(ev); w.link.onFrame(Buffer.from(JSON.stringify(ev))); return ev }
const picture = [{ type: 'image', data: { file: `base64://${PNG.toString('base64')}` } }]
const closed = (w, ev) => { const m = JSON.parse(read(w.mark)); return m.at > ev.time || m.done.some(([id]) => id === String(ev.message_id)) }
const given = (w, ev) => count(w, `这条编号 ${ev.message_id}：`) + count(w, `mid="${ev.message_id}"`) // 抬头的样子各版本不一样
/** 换一份 onebot 的设置再起来*/
const again = async (w, set) => { w.qq.inboundQueue?.stop(); w.crash(); Object.assign(w, set); await w.boot() }
{
  const w = await world('real-slow', { onebot })
  await again(w, { slow: new Promise(() => {}) })
  const t = now()
  const pic = comes(w, picture, t)
  const word = comes(w, '到家了', t)
  await until(() => closed(w, word))
  ok(given(w, word) === 1 && !closed(w, pic), 's1 图还在下，后来的话先给她了：图那条还算没管完')
  w.finish()
  await again(w, { slow: undefined })
  await until(() => given(w, pic) === 1, 4000)
  ok(given(w, pic) === 1 && given(w, word) === 1, 's2 这时候断电：再起来图那条补上，给过的不重')
}
{
  const w = await world('real-queue-command', { onebot })
  await again(w, { queued: 1500 })
  const said = comes(w, '药放哪儿了')
  const command = comes(w, '/status')
  await until(() => closed(w, command))
  ok(!closed(w, said), 's3 onebot 开着连发合并，斜杠命令不等、先走完了：前面那句还在攒着，不算管过')
  await again(w, { queued: 50 })
  await until(() => given(w, said) === 1, 4000)
  ok(given(w, said) === 1, 's4 这时候断电：再起来补上')
}
{
  const w = await world('real-queue-late', { onebot })
  let release
  await again(w, { queued: 300, slow: new Promise((resolve) => { release = resolve }) })
  const t = now()
  const pic = comes(w, picture, t)
  await sleep(500)
  const late = comes(w, '同一秒的下一句', t)
  release()
  await until(() => closed(w, pic))
  ok(!closed(w, late), 's5 前一条走完的时候，同一秒的后一条还在攒着：不算管过')
  await again(w, { slow: undefined })
  await until(() => given(w, late) === 1, 4000)
  ok(given(w, late) === 1, 's6 这时候断电：再起来补上')
}
done(root)
