// Telegram 一条装不下的回话：接上真的 fish-telegram 发送那一头（只有 Bot API 是假的），看拆成几条、断在半路怎么跟她说、会不会乱序。
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { listen } from '../../fish-telegram/index.mjs'
import { BotError } from '../../fish-telegram/bot.mjs'
import { done, mount, ok, sleep } from './_harness.mjs'

const m = await mount({ name: 'telegram-long' })
const realTimeout = globalThis.setTimeout
globalThis.setTimeout = (fn, ms = 0, ...a) => realTimeout(fn, ms >= 400 ? ms / 100 : ms, ...a) // 两条之间的停顿跑快一点
const attach = m.listeners['mochi-fish/telegram'][0]
const OWNER = 10002
let outs = []
let faults = [] // 按次序用：Error 就抛，别的照常收下
const stop = new AbortController()
const call = async (method, body, signal) => {
  if (method === 'getMe') return { id: 10001, is_bot: true, username: 'TestBot' }
  if (method === 'getUpdates') return new Promise((_, no) => signal.addEventListener('abort', () => no(new BotError()), { once: true }))
  outs.push(body)
  await sleep(1)
  const f = faults.shift()
  if (f) throw f
  return { message_id: 700 + outs.length, chat: { id: body.chat_id } }
}
let link
const dir = join(m.tmp, 'telegram')
mkdirSync(dir)
const STICKER = 'tg-sticker-0123456789abcdef'
writeFileSync(join(dir, 'stickers.json'), JSON.stringify({ bot: 10001, owner: OWNER, refs: { [STICKER]: '编的贴纸' } }))
const running = listen({ bot: 10001, owner: OWNER, offset: 1, operations: true }, call, (a) => (link = attach(a)), stop.signal, dir)
while (link === undefined) await sleep(5)
const send = m.registered.get('im_send')
const say = (chat, text, more = {}, signal = undefined) => send.execute({ chat, text, ...more }, { agent: m.mainAgent, name: 'im_send', signal })
const take = () => { const all = outs; outs = []; return all }
const texts = (all) => all.map((o) => o.text)

const story = Array.from({ length: 1500 }, (_, i) => `第${i + 1}句话。`).join('') // 九千多字，没有换行
let r = await say('telegram:owner', story, { reply_to: '7' })
let all = take()
ok(all.length === 3 && all.every((o) => o.text.length <= 4096 && o.text.endsWith('。') && o.chat_id === OWNER) && texts(all).join('') === story, 'a) 九千多字分三条，在句末断，按次序，一个字不少')
ok(all[0].reply_parameters?.message_id === 7 && all[1].reply_parameters === undefined && all[2].reply_parameters === undefined, 'b) 引用只跟第一条')
ok(r.ok === true && /已发到 telegram:owner。分成 3 条发的/.test(r.message) && r.said === story, 'c) 告诉她分了几条，交回去的是整句')
r = await say('telegram:owner', '嗯\n好的')
ok(r.ok === true && texts(take()).join('|') === '嗯\n好的', 'd) 放得下的不拆，换行照留')

const [one, two, three] = texts(all)
faults = [undefined, new BotError(403)]
r = await say('telegram:owner', story)
all = take()
ok(!r.ok && all.length === 2 && r.message.startsWith('只发出去前 1 条，后面没发出去：Telegram 拒绝发送') && r.message.endsWith(`没发的从「${two.slice(0, 20)}」开始。`), 'e) 第二条被拒：说清前一条到了，没发的从哪一句开始')
faults = [undefined, new BotError()]
r = await say('telegram:owner', story)
all = take()
ok(!r.ok && all.length === 2 && all[1].text === two && r.message.startsWith('前 1 条发出去了；第 2 条不知道到没到，后面 1 条没发（') && r.message.includes(`没发的从「${three.slice(0, 20)}」开始`), 'f) 第二条断线：前一条到了、这一条不知道、后一条没发，分开说；没有自己重发')
for (const err of [new BotError(), new BotError(502)]) {
  faults = [err]
  r = await say('telegram:owner', '你好')
  ok(!r.ok && take().length === 1 && /不知道这句到没到/.test(r.message) && /可能没收到，也可能已经收到/.test(r.message) && /请勿照原样重复发送/.test(r.message) && !r.message.includes('没发的从') && r.said === undefined, `g) ${err.message}：说清可能没到，也不叫她照着重发`)
}

// 主人按停的时候第二条正等限流：后面的不发。宿主只留得住照取消的样子抛出去的话，所以是抛
const halt = new AbortController()
faults = [undefined, new BotError(429, 30)]
const stopped = say('telegram:owner', story, {}, halt.signal).then(() => undefined, (e) => e)
while (outs.length < 2) await sleep(5)
halt.abort()
r = await stopped
ok(take().length === 2 && r?.name === 'AbortError' && r.message.startsWith('只发出去前 1 条，后面没发出去：Telegram 正在限流') && r.message.endsWith(`没发的从「${two.slice(0, 20)}」开始。`), 'h) 等限流时按停：不等了，后面的不发，说清到了哪儿')

// 长的还没发完，同一个聊天又来一句：排在后面；别的聊天不用等
await Promise.all([say('telegram:owner', story), say('telegram:owner', '后来的一句'), say('telegram:-10003', '群里')])
all = take()
ok(texts(all.filter((o) => o.chat_id === OWNER)).join('|') === [one, two, three, '后来的一句'].join('|'), 'i) 同一个聊天后来的不插到中间')
ok(all.findIndex((o) => o.chat_id === -10003) < 2, 'j) 别的聊天不等这一串发完')

// telegram 工具发图片：说明太长也分几条发，中途按停一样要说得清前几条到了、没发的从哪一句开始
m.turn(1, '桌面上打的字', { kind: 'user', clientTimeZone: 'UTC' })
const tool = (name, args, signal) => m.registered.get(name).execute(args, { agent: m.mainAgent, name, signal }).then(undefined, (e) => e)
const photo = { method: 'sendPhoto', params: { chat_id: 'owner', photo: 'https://example.com/a.jpg', caption: story } }
const stopAt = async (n, go) => {
  const ac = new AbortController()
  const p = go(ac.signal)
  while (outs.length < n) await sleep(1)
  ac.abort()
  return { r: await p, all: take() }
}
{
  const { r, all } = await stopAt(2, (signal) => tool('telegram', photo, signal))
  const rest = story.slice(all[0].caption.length + (all[1].text?.length ?? 0))
  ok(all.length === 2 && r.name === 'AbortError' && /前 2 条已经发出（第一条带着文件）/.test(r.message) && r.message.includes(`从「${rest.slice(0, 20)}」开始`), `l) 图片的长说明发到第二条时按停：后面的不发，到了哪儿也留得住（${r.message}）`)
}
{
  const { r, all } = await stopAt(1, (signal) => tool('telegram', { method: 'sendMessage', params: { chat_id: 'owner', text: '一句' } }, signal))
  ok(all.length === 1 && r.name === 'AbortError' && r.message.includes('message_id'), 'm) 只有一条、发着时按停：回来的结果照样给她')
  const calm = await tool('telegram', { method: 'getMe' }, new AbortController().signal)
  ok(calm.ok === true && calm.name === undefined, 'n) 没人按停：照常交回结果')
}
{
  const sticker = (signal) => tool('qqbot_send_file', { file_path: STICKER, chat: 'telegram:owner' }, signal)
  const { r, all } = await stopAt(1, sticker)
  ok(all[0].sticker === '编的贴纸' && r.name === 'AbortError' && r.message === '已发出 Telegram 贴纸。', 'o) 贴纸发着时按停：发出去了就说发出去了')
  const ac = new AbortController()
  ac.abort()
  const late = await sticker(ac.signal)
  ok(take().length === 0 && late.name === 'AbortError' && late.message === '没发出去：这一轮被停下了', `p) 还没轮到发就停了：说没发出去，不说成贴纸不对（${late.message}）`)
}

// 更早的 fish-telegram 没有 split 和 turn
stop.abort()
await running
const old = []
const again = attach({ send: async (...a) => { old.push(a); return ['1'] } })
r = await say('telegram:owner', story)
ok(r.ok === true && old.length === 1 && old[0][1] === story, 'k) 配更早的 fish-telegram 照旧整条交给它')
again.close()
done(m.tmp)
