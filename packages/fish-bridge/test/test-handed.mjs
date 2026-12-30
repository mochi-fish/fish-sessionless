// 第 71 条：交给她了、还没答完，DSH 就关了（崩了，或者好好退出）。重启后接着答一次：还是原来那个人的话，不重说，不没完没了。
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { more, quiet, read, root, seen, textOf, world } from './_lib/fake-host.mjs'
import { splitText } from '../../fish-telegram/bot.mjs'
import { done, GROUP, ok, OWNER, sleep, until } from './_harness.mjs'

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

// Telegram 一条装不下的由 fish-telegram 拆，重启后也要照它那样拆，才说得清到了哪儿
const story = Array.from({ length: 1500 }, (_, i) => `第${i + 1}句话。`).join('')
const [, two, three3] = splitText(story)
const head = (s) => `「${s.slice(0, 60)}…」`
/** 她往 Telegram 发一句；两条之间那几秒停顿跑快一点*/
const telling = async (name, text, go, telegram = { split: (s) => splitText(s) }) => {
  const w = await world(name, { telegram })
  await w.in(() => w.tg.receive('讲讲', null, null, { id: 11, original: '讲讲' }))
  const real = globalThis.setTimeout
  globalThis.setTimeout = (fn, ms = 0, ...a) => real(fn, ms >= 2000 ? ms / 100 : ms, ...a)
  try { await go(w, text) } finally { globalThis.setTimeout = real }
  await w.boot()
  return { w, t: textOf(await more(w, 2)) }
}
{
  const { w, t } = await telling('tg-part-stopped', story, async (w, text) => {
    const turn = new AbortController()
    const sending = w.send('telegram:owner', text, Infinity, turn.signal).catch((err) => err)
    await until(() => w.sent.length === 1, 5000)
    turn.abort()
    w.quit()
    await sending
  })
  ok(w.sent.length === 1 && t.includes(`已经发出去的：${head(story)}。`) && t.includes(`后面的 2 条没发出去，从${head(two)}开始。`) && !t.includes('不完全一样'), `p4 Telegram 长回话发了一条就停：重启后说得清剩下的从哪一句接（${t.split('\n').slice(2).join(' / ')}）`)
}
{
  const { t } = await telling('tg-part-crash', story, async (w, text) => {
    void w.send('telegram:owner', text, 2)
    await until(() => w.sent.length === 2, 5000)
    w.crash()
  })
  ok(t.includes(`已经发出去的：${head(story)}。`) && t.includes(`${head(two)}不知道到没到`) && t.includes('它后面的 1 条没发出去') && !t.includes('不完全一样'), 'p5 Telegram 第二条正发着时崩：说得清是哪一条不知道到没到')
}
{
  const { w, t } = await telling('tg-part-all', story, async (w, text) => {
    await w.send('telegram:owner', text)
    w.crash()
  })
  ok(w.sent.length === 3 && t.includes(`已经发出去的：${head(story)}${head(two)}${head(three3)}。`) && !t.includes('没发出去') && !t.includes('不完全一样'), 'p6 Telegram 几条都发完才崩：照原话说全都发了')
}
{
  const { w, t } = await telling('tg-old', story, async (w, text) => {
    await w.send('telegram:owner', text)
    w.crash()
  }, {})
  ok(w.sent.length === 1 && t.includes(`已经发出去的：${head(story)}。`) && !t.includes('没发出去'), 'p7 更早的 fish-telegram 不拆，整条发的：照一条说')
}
{
  const { w, t } = await telling('tg-run', '润：在的', async (w, text) => {
    await w.send('telegram:owner', text)
    w.crash()
  })
  ok(w.sent[0].text === '润：在的' && t.includes('已经发出去的：「润：在的」。'), 'p8 发 Telegram 时「润：」是照原样发的，也照原样说')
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
  const w = await world('never-lost')
  w.say({ kind: 'user', clientTimeZone: 'UTC' }, '桌面上的话')
  await w.owner('排着还没轮到的')
  w.crash()
  let asked = 0
  w.refuse = () => (asked += 1) <= 2
  await w.boot()
  await until(() => asked === 2, 4000)
  await sleep(50)
  ok(w.prompts.length === 1 && read(w.file).includes('"tries":0'), 'r3 宿主连着两次没收下：不算叫过她')
  const p = await more(w, 2, 5000)
  ok(textOf(p).includes('排着还没轮到的') && seen(p) === `owner a qq:private:${OWNER}`, 'r4 宿主肯收了：还没到她眼前的那条照样给她，没有丢')
  w.finish()
  ok(await quiet(w, 2) && !existsSync(w.file), 'r5 答完就划掉')
}
{
  // 叫过一次、又断了，第二次宿主没收下：退回叫过一次的样子，那一次里发出去的照样说
  const w = await world('refused-later')
  w.say({ kind: 'user', clientTimeZone: 'UTC' }, '桌面上的话')
  await w.owner('讲讲')
  w.crash()
  await w.boot()
  await more(w, 2)
  void w.send(`qq:private:${OWNER}`, three, 2)
  await until(() => w.sent.length === 2, 5000)
  w.crash()
  let asked = 0
  w.refuse = () => (asked += 1) <= 1
  await w.boot()
  const t = textOf(await more(w, 3, 4000))
  ok(asked === 2 && t.includes('接着答') && t.includes('已经发出去的：「第一句先说。」') && !t.includes('重启之前收到的'), `r6 她看过一次的不当成没看过的再给，发过的照样说（${t.split('\n').slice(1).join(' / ')}）`)
}
{
  const w = await world('one-refused')
  await w.owner('这个聊天送不进去')
  await w.group('这个聊天好好的')
  w.crash()
  w.refuse = (req) => textOf(req).includes(`qq:private:${OWNER}`)
  await w.boot()
  ok(textOf(await more(w, 3, 5000)).includes('这个聊天好好的'), 'r7 一个聊天宿主不收：不挡着别的聊天')
  w.refuse = false
  w.finish()
  ok(/接着答/.test(textOf(await more(w, 4, 5000))), 'r8 肯收了，那一个也接着答')
}
{
  const w = await world('picture-gone', { store: { imageLimits: { maxImagesPerMessage: 3, maxMessageImageBytes: 1000 }, saveImage: async ({ data }) => ({ attachmentId: `att-${data}` }) } })
  w.say({ kind: 'user', clientTimeZone: 'UTC' }, '桌面上的话')
  await w.in(() => w.tg.receive('看这张', { data: Buffer.from('甲'), mediaType: 'image/png', name: '甲.png' }, null, { id: 11, original: '看这张' }))
  ok(w.prompts[0].content.length === 2, 'r9 来的时候带着画面')
  w.crash()
  let asked = 0
  w.refuse = (req) => { asked += 1; return req.content.length > 1 } // 附件没了，带画面的宿主都不收
  await w.boot()
  const p = await more(w, 2, 6000)
  ok(asked === 3 && textOf(p).includes('看这张') && textOf(p).includes('原来带的画面没附上'), 'r10 画面没了、宿主不收：再试两次以后只送字，不会一直送不进去')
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
