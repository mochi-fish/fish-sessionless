// Telegram 和 QQ 共用第 55 条的防抖：同一个聊天攒成一轮，图片、引用、编号逐条对得上，权限按最严的，重启后补送。
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openFactStore } from '@mochi-fish/ledger-core/fact-store'
import { done, mount, ok, sleep, until } from './_harness.mjs'

// 假的宿主附件仓：一条消息最多 3 张图
const saved = []
const store = {
  imageLimits: { maxImagesPerMessage: 3, maxMessageImageBytes: 1000 },
  saveImage: async ({ data }) => { saved.push(String(data)); return { attachmentId: 'att-' + data } },
}
const pic = (name) => ({ data: Buffer.from(name), mediaType: 'image/png', name: name + '.png' })
const sources = []
let fail = 0
let vision = true

const m = await mount({ name: 'telegram-debounce' })
const get = m.ctx.get
const sc = get('sessionController')
const prompt = sc.prompt
sc.prompt = async (req, signal) => { if (fail > 0) { fail -= 1; throw new Error('编的：没送成') } return prompt(req, signal) }
m.ctx.get = (n) => n === 'attachments' ? store
  : n === 'agents' ? { get: () => ({ model: { current: () => ({ provider: 'p', model: 'm' }) } }) }
    : n === 'llm' ? { resolveModelInfo: async () => ({ inputModalities: vision ? ['text', 'image'] : ['text'] }) }
      : get(n)
m.ctx.emit = (name, row) => { if (name === 'dsh-fish/source') sources.push(row) }

const file = join(m.tmp, 'facts.db')
const script = join(m.tmp, 'sync.mjs')
writeFileSync(script, '')
writeFileSync(join(m.stateDir, 'local-bridge.fact-sync.json'), JSON.stringify({ on: true, factDb: file, script }))
const db = openFactStore(file)
const pendingFile = join(m.stateDir, 'local-bridge.debounce-pending.json')
const debounce = (ms, maxMs = 5000) => writeFileSync(join(m.stateDir, 'local-bridge.debounce.json'), JSON.stringify({ ms, maxMs }))
const tg = m.listeners['mochi-fish/telegram'][0]({
  messageKey: (chat, mid) => 'fixture:' + String(chat).split(':')[0] + ':' + mid,
  send: async () => ['1'],
})
const room = (speakerId, speakerName, chat = '-10000002:8') => ({ chat, speakerId: 'telegram:' + speakerId, speakerName })
const next = async (n) => { await until(() => m.prompts.length >= n); return m.prompts[n - 1] }
const textOf = (p) => p.content[0].text
const images = (p) => p.content.slice(1).map((x) => x.attachment.attachmentId).join()

// 一条：逐字和不攒时一样
debounce(0)
const one = ['单独一条', pic('a'), null, { id: 601, quote: '〔引用〕\n> 早', picture: pic('b') }]
await tg.receive(...one)
const plain = await next(1)
debounce(150)
await tg.receive(...one)
ok(m.prompts.length === 1 && existsSync(pendingFile), 'd1 开着时先攒着，并且已经存盘')
ok(!readFileSync(pendingFile, 'utf8').includes('"data"'), 'd2 待送文件里只有附件的引用，没有图片本身')
const held = await next(2)
ok(JSON.stringify(plain.content) === JSON.stringify(held.content) && held.content.length === 3, 'd3 只有一条时，正文和图片与不攒时逐字一样')
await until(() => !existsSync(pendingFile))
ok(!existsSync(pendingFile), 'd4 送成以后待送文件清掉')

// 私聊连发：一轮，编号、引用、图号逐条对得上
await tg.receive('第一句', null, null, { id: 611, original: '第一句' })
await tg.receive('第二句', pic('c'), null, { id: 612, original: '第二句', quote: '〔引用 · 你〕\n> 旧话', picture: pic('d') })
await tg.receive('第三句', pic('e'), null, { id: 613, original: '第三句' })
let p = await next(3)
let t = textOf(p)
ok(p.requestId.endsWith('-a') && sources.at(-1).owner === true, 'd5 都是本人的：照旧按本人的算')
ok(/接连来了 3 条/.test(t) && /第 1 条（[\d:]+ · 这条编号 611）：\n第一句\n第 2 条（[\d:]+ · 这条编号 612）：\n〔引用 · 你〕\n> 旧话\n〔这次来信〕\n第二句（图 1）（图 2 是引用的）\n第 3 条（[\d:]+ · 这条编号 613）：\n第三句（图 3）$/.test(t), 'd6 按先后排，编号、引用、图号都在')
ok(images(p) === 'att-c,att-d,att-e', 'd7 图片按图号的顺序附上')
await until(() => db.prepare('SELECT count(*) n FROM facts').get().n === 3)
ok(db.prepare('SELECT body, speaker FROM facts ORDER BY rowid').all().map((r) => r.speaker + r.body).join() === 'owner第一句,owner第二句,owner第三句', 'd8 事实库仍是一条一条记')

// 带外部引用的混进来：整批按混合的算
await tg.receive('问一句', null, null, { id: 621 })
await tg.receive('看这个', null, null, { id: 622, quote: '〔外部引用〕\n> 编的', foreign: true })
p = await next(4)
ok(p.requestId.endsWith('-x'), 'd9 有一条带着别人的话，整批不给本人的完整权限')

// 群：同一话题并、不同话题不并；几个人说的不记成一个人
await tg.receive('甲：早', null, room(10002, '甲'), { id: 631 })
await tg.receive('乙：早', null, room(10003, '乙'), { id: 632 })
await tg.receive('丙：别的话题', null, room(10004, '丙', '-10000002:9'), { id: 633 })
await next(6)
const two = m.prompts.slice(4)
const topic8 = two.find((x) => textOf(x).includes('telegram:-10000002:8）'))
const topic9 = two.find((x) => textOf(x).includes('telegram:-10000002:9）'))
ok(topic8?.requestId.endsWith('-m') && /接连有 2 条叫到你：[\d:]+ 甲、[\d:]+ 乙。/.test(textOf(topic8)) && topic9 && !textOf(topic8).includes('丙'), 'd10 同一话题并成一轮，别的话题另起一轮')
const src = (x) => sources.find((s) => s.rpcId === x.requestId)
ok(src(topic8).guest && src(topic8).speakerId === undefined && src(topic9).speakerId === 'telegram:10004', 'd11 几个人的一批不记成其中一个人，单独一条的照记')

// 图超过宿主一条消息的上限：前面的先送，不丢图
for (const x of ['f', 'g', 'h', 'i']) await tg.receive('相册', pic(x), null, { id: 640 })
await next(8)
ok(images(m.prompts[6]) === 'att-f,att-g,att-h' && images(m.prompts[7]) === 'att-i', 'd12 四张图、上限三张：分两轮，一张不少')

// 攒着的时候换成看不了图的模型：只送字，写明没附上
await tg.receive('甲图', pic('j'), null, { id: 651 })
await tg.receive('一句', null, null, { id: 652 })
vision = false
p = await next(9)
vision = true
ok(p.content.length === 1 && textOf(p).includes('甲图（画面没附上）'), 'd13 模型看不了图：只送字，写明画面没附上')

// 送不进去：没有原路，留着；有新话来就一起送
fail = 1
await tg.receive('没送成的', null, null, { id: 661 })
await until(() => fail === 0)
await sleep(50)
ok(m.prompts.length === 9 && readFileSync(pendingFile, 'utf8').includes('没送成的'), 'd14 没送成的留在待送文件里')
await tg.receive('又来一句', null, null, { id: 662 })
p = await next(10)
ok(p.requestId.endsWith('-a') && textOf(p).indexOf('没送成的') > 0 && textOf(p).indexOf('没送成的') < textOf(p).indexOf('又来一句'), 'd15 新话来了一起送，先后不乱')

// 攒着时关掉：当场送
debounce(60_000, 60_000)
await tg.receive('攒着', null, null, { id: 671 })
debounce(0)
await tg.receive('关了', null, null, { id: 672 })
p = await next(11)
ok(/攒着[\s\S]*关了/.test(textOf(p)), 'd16 刚关上时，攒着的和这一条一起马上送')
// 重启前留下的：另起一份桥读回来补送。按别人的话算，不给删本人原信的权限；图片还在，原话照记
debounce(60_000, 60_000)
await tg.receive('重启前说的', pic('k'), null, { id: 681, original: '重启前说的' })
await tg.receive('删我这条', null, room(10001, '本人'), { id: 682, pairedSender: true })
debounce(50, 200)
tg.close()
// 假宿主的这几样要在桥起来之前换好：桥起来 200 毫秒后就补送，慢的机器上 mount 回来得比它晚
const r = await mount({
  name: 'telegram-debounce', tmp: m.tmp,
  beforeApply: (ctx) => {
    const get2 = ctx.get
    ctx.get = (n) => (n === 'attachments' ? store : n === 'agents' || n === 'llm' ? m.ctx.get(n) : get2(n))
    ctx.emit = m.ctx.emit
  },
})
const ops = []
r.listeners['mochi-fish/telegram'][0]({ tool: { name: 'telegram', execute: async (_, scope) => { ops.push(scope); return { ok: true } } } })
await until(() => r.prompts.length >= 2)
const dm = r.prompts.find((x) => textOf(x).includes('telegram:owner）'))
const gr = r.prompts.find((x) => textOf(x).includes('telegram:-10000002:8）'))
ok(dm?.requestId.endsWith('-m') && src(dm).guest && !src(dm).owner, 'd17 重启前的私聊补送，按别人的话算')
ok(/重启之前收到的/.test(textOf(dm)) && /这条编号 681/.test(textOf(dm)) && images(dm) === 'att-k', 'd18 写明是重启前收到的，编号和图片都在')
r.deliver(gr, 1)
await r.registered.get('telegram').execute({}, { agent: r.mainAgent })
ok(ops.length === 1 && !ops[0].trusted && !ops[0].ownerPostId, 'd19 重启前留下的不带删除权限')
await until(() => db.prepare("SELECT 1 FROM facts WHERE body = '重启前说的'").get())
ok(db.prepare("SELECT speaker FROM facts WHERE body = '重启前说的'").get()?.speaker === 'owner', 'd20 原话照记进事实库')
db.close()
done(m.tmp)
