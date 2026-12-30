// 第 72 条：DSH 没开着的时候主人在 QQ 私聊里说的，起来以后从 QQ 的记录里补上：一轮、一次，还算主人说的；断在哪儿都不重、不丢。
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { more, quiet, read, root, seen, textOf, WAIT, world } from './_lib/fake-host.mjs'
import { done, GUEST, ok, OWNER, SELF, sleep, until } from './_harness.mjs'

// 假的 QQ 那头和假的 onebot 管道：来一条就照 plain 的样子写好抬头交下去
const now = () => Math.floor(Date.now() / 1000)
const hour = 3600
const pad = (n) => String(n).padStart(2, '0')
let ids = 700
const qqSays = (who, text, t = now()) => ({ post_type: 'message', message_type: 'private', user_id: Number(who), self_id: Number(SELF), message_id: ++ids, time: t, raw_message: text, message: [{ type: 'text', data: { text } }], sender: { user_id: Number(who), nickname: '某人' } })
const rec = (globalThis.__fakeOnebot ??= { sent: [], fellBack: [], frames: [] })
rec.normalize = (ev) => {
  if (ev?.message_type !== 'private' && ev?.message_type !== 'group') return null
  const [kind, uid, gid] = [ev.message_type, String(ev.user_id), String(ev.group_id ?? '')]
  return { kind, userId: uid, groupId: gid, chatId: kind === 'group' ? `group:${gid}` : `private:${uid}`, messageId: String(ev.message_id), text: ev.raw_message, raw: ev.raw_message, segments: ev.message, media: [], nickname: '某人', time: ev.time }
}
rec.processInbound = async function (x) {
  if (x.text === '[下载很慢的图]') await sleep(rec.slow ?? 0)
  if (x.text === '[会出错的]' && rec.broken) throw new Error('编的：这条没处理成')
  const at = new Date(x.time * 1000)
  const body = x.text.split('\n').map((l) => `　　${l}`).join('\n')
  await this.dispatchFollowup(x.chatId, `${pad(at.getHours())}:${pad(at.getMinutes())} 某人（QQ ${x.userId}）私聊你，这条编号 ${x.messageId}：\n${body}`, x.userId === OWNER ? 'admin' : 'member', '某人')
}

/** QQ 那头的记录（重启也在）、当场来的一条、她回的一句*/
const chat = async (name, opts = {}) => {
  const w = await world(name, opts)
  Object.assign(w, { history: [], asked: 0, fail: undefined })
  const boot = w.boot
  w.wire = () => {
    w.qq.guardedConnectionCall = async (action, params) => {
      if (action !== 'get_friend_msg_history') return {}
      w.asked += 1
      w.lastAsk = params
      const err = w.fails?.shift() ?? w.fail
      if (err) throw err
      return { messages: w.history.slice(-params.count) }
    }
    const deliver = w.qq.sendToChat
    w.qq.sendToChat = async (to, text) => { const r = await deliver(to, text); if (to === `private:${OWNER}`) w.history.push(qqSays(SELF, text)); return r }
    w.qq.deps.connection.selfId = SELF
  }
  w.boot = async () => {
    const go = boot() // 接好假的 QQ 要赶在桥去翻记录之前
    await go
    w.wire()
  }
  w.wire()
  /** 当场来的：QQ 那头记下，同时递给 onebot*/
  w.live = async (text, who = OWNER) => { const ev = qqSays(who, text); w.history.push(ev); await w.qq.handleInbound(ev); return ev }
  /** DSH 关着的时候来的：只有 QQ 那头有*/
  w.away = (text, t, who = OWNER) => { const ev = qqSays(who, text, t); w.history.push(ev); return ev }
  w.next = async (n = w.prompts.length + 1, ms = 3000) => { const p = await more(w, n, ms); return textOf(p) }
  w.reply = async (text = '嗯。') => { await w.send(`qq:private:${OWNER}`, text); w.finish() }
  w.last = () => JSON.parse(read(w.mark) || 'null')
  /** 上次管到 t 为止*/
  w.since = (t) => writeFileSync(w.mark, JSON.stringify({ v: 1, at: t, done: [], open: [] }))
  return w
}
const count = (w, s) => w.prompts.filter((p) => textOf(p).includes(s)).length

{
  const w = await chat('first')
  w.crash()
  rmSync(w.mark, { force: true })
  w.away('装上以前的旧话', now() - hour)
  await w.boot()
  ok(await quiet(w, 0) && w.asked === 0, 'a1 头一次用、没有「上次」：不去翻，也不把以前的话翻出来')
  ok(existsSync(w.mark) && w.last().at >= now() - 5, 'a2 从现在记起')
  w.crash()
  w.away('装上以后关着的时候说的', now() + 1)
  await w.boot()
  ok((await w.next()).includes('装上以后关着的时候说的') && count(w, '旧话') === 0, 'a3 下一次关了再开就补得上')
}

for (const how of ['crash', 'quit']) {
  const w = await chat(`away-${how}`)
  await w.live('关之前说的')
  await w.next(1)
  await w.reply('知道了')
  const kept = read(w.mark)
  ok(!kept.includes('关之前') && !kept.includes(OWNER) && kept.length > 0, `b1 ${how}：盘上只有时刻和消息编号`)
  w[how]()
  await sleep(1100) // 下一秒
  const said = [w.away('第一件：药吃了'), w.away('第二件：明天几点\n要带什么'), w.away('第三件：到家说一声')]
  await w.boot()
  const p = await more(w, 2, 3000)
  const t = textOf(p)
  ok(['第一件', '第二件', '第三件'].every((s) => t.includes(s)) && t.includes('这 3 条是 DSH 没开着的时候发来的') && !t.includes('关之前说的'), `b2 ${how}：没有人再开口，三条合成一轮补给她，管过的不再给`)
  ok(t.indexOf('第一件') < t.indexOf('第二件') && t.indexOf('第二件') < t.indexOf('第三件') && said.every((ev) => t.includes(`这条编号 ${ev.message_id}：`)), `b3 ${how}：按先后排，编号照旧在，引用得了`)
  ok(seen(p) === `owner a qq:private:${OWNER}`, `b4 ${how}：还算主人说的（${seen(p)}）`)
  await w.reply()
  ok(await quiet(w, 2), `b5 ${how}：只给一次`)
  w[how]()
  await w.boot()
  ok(await quiet(w, 2), `b6 ${how}：再重启也不再给`)
}

{
  const w = await chat('old')
  w.crash()
  const t0 = now() - 30 * hour
  w.since(t0 - hour)
  w.away('昨天说的', t0)
  w.away('太早的', now() - 80 * hour)
  w.history.sort((a, b) => a.time - b.time)
  await w.boot()
  const t = await w.next(1)
  const d = new Date(t0 * 1000)
  ok(t.includes(`第 1 条（${d.getMonth() + 1} 月 ${d.getDate()} 日 ${pad(d.getHours())}:${pad(d.getMinutes())}）`), 'c1 隔了天的写上是哪天')
  ok(!t.includes('太早的'), 'c2 三天以前的不翻出来')
  const router = JSON.parse(readFileSync(join(w.m.stateDir, 'local-bridge.router.json'), 'utf8'))
  ok(Math.abs(router.lastInbound[`qq:private:${OWNER}`] - t0 * 1000) < 2000, 'c3 主人是那会儿来过，不当成刚刚')
}

{
  const w = await chat('many')
  w.crash()
  w.since(now() - 10 * hour)
  for (let i = 1; i <= 30; i++) w.away(`第${i}句话`, now() - 5 * hour + i)
  w.away('/status', now() - 2 * hour)
  w.away('/tmp 这个目录满了', now() - 2 * hour)
  await w.boot()
  const t = await w.next(1)
  ok(!t.includes('第10句话') && t.includes('第11句话') && t.includes('第30句话') && t.includes('更早的还有 10 条没带上，要看用 qq_history 翻'), 'd1 太多了只给后面 20 条，没带上的说有几条')
  ok(!t.includes('　　/status') && t.includes('另有 2 条是给 QQ 插件的斜杠命令，过了时候，没有执行'), 'd2 过了时候的斜杠命令不执行，也告诉她')
  await w.reply()
  w.crash()
  await w.boot()
  ok(await quiet(w, 1), 'd3 没带上的也算管过，下次不再翻出来')
}

{
  const w = await chat('talking')
  await w.live('之前')
  await w.next(1)
  await w.reply()
  w.crash()
  await sleep(1100)
  w.away('关着时说的')
  await w.boot()
  await w.live('你在吗')
  const t = await w.next(2)
  ok(t.includes('关着时说的') && t.includes('你在吗') && t.indexOf('关着时说的') < t.indexOf('你在吗') && t.includes('第 1 条是 DSH 没开着的时候发来的'), 'e1 还没轮到补他就先开口了：补的排前面，和这句合成一轮')
  await w.reply()
  ok(await quiet(w, 2) && count(w, '关着时说的') === 1 && count(w, '你在吗') === 1, 'e2 两句都只给一次')
}

{
  // 断在补到一半的每一处
  const w = await chat('half', { ms: 60 })
  await w.live('之前')
  await w.next(1)
  await w.reply()
  w.crash()
  await sleep(1100)
  w.away('[下载很慢的图]')
  rec.slow = 1500
  await w.boot()
  await until(() => w.asked === 1 && w.last().open.length === 1, 3000)
  w.crash()
  ok(w.prompts.length === 1 && w.last().open.length === 1, 'f0 正下着图就断了：记着还没管完')
  rec.slow = 0
  // 这中间她在这里说过别的话：记着没管完的那条照样要补
  w.history.push(qqSays(SELF, '（主动说的一句）'))
  const before = read(w.mark)
  await sleep(1600)
  await w.boot()
  ok((await w.next(2)).includes('[下载很慢的图]'), 'f1 再起来接着补，不丢')
  await w.finish()
  w.crash()
  writeFileSync(w.mark, before) // 宿主收下了，断电时桥还没来得及记成管过
  await w.boot()
  ok(await quiet(w, 2), 'f2 宿主的会话记录里已经有这个编号：不再给一遍')
}

{
  // 和第 55 条：关的时候还攒着的，由待送文件补
  const w = await chat('waiting', { ms: 60_000 })
  void w.live('攒着的一句')
  await until(() => existsSync(w.pending) && w.last().open.length === 0)
  const marked = w.last()
  const at = w.history.at(-1).time
  w.crash()
  writeFileSync(w.mark, JSON.stringify({ ...marked, at, done: [], open: [] })) // 攒下了、还没记成管过就断了
  await sleep(1100)
  w.away('关了以后说的')
  writeFileSync(join(w.m.stateDir, 'local-bridge.debounce.json'), JSON.stringify({ ms: 10, maxMs: WAIT }))
  await w.boot()
  await until(() => count(w, '关了以后说的') === 1 && count(w, '攒着的一句') === 1, 4000)
  await w.finish()
  ok(await quiet(w, 2) && count(w, '攒着的一句') === 1 && count(w, '关了以后说的') === 1, `g1 攒着的由待送文件补、关了以后的从记录里补，各一次（${w.prompts.length} 轮）`)
  ok(textOf(w.prompts[0]).includes('重启之前收到的') && !textOf(w.prompts[1]).includes('重启之前'), 'g2 先收到的先给')
}

{
  // 和第 71 条：交给她了、没答完的，由接着答来管
  const w = await chat('answering')
  await w.live('讲个故事')
  await w.next(1)
  w.crash()
  await sleep(1100)
  w.away('算了先不讲')
  await w.boot()
  await until(() => count(w, '算了先不讲') === 1, 4000)
  for (let i = 0; i < 4 && w.running; i++) { w.finish(); await sleep(50) }
  ok(await quiet(w, w.prompts.length) && count(w, '讲个故事') === 1 && count(w, '算了先不讲') === 1, 'h1 没答完的那句不从记录里再翻出来')
}

{
  const w = await chat('no-api')
  w.crash()
  await sleep(1100)
  w.away('翻不到的')
  w.fail = new Error('OneBot action failed (retcode 1404): 不支持的 Api')
  await w.boot()
  ok(await quiet(w, 0) && w.asked === 1, 'i1 QQ 那头没有这个接口：问一次就算了')
  await sleep(1100) // 管到哪儿按秒记：和翻不到的那条错开
  await w.live('现在说的')
  ok((await w.next(1)).includes('现在说的') && w.asked === 1, 'i2 当场来的照常给她')
  await w.reply()
  w.fail = undefined
  w.crash()
  await w.boot()
  ok(await quiet(w, 1), 'i3 后来管到了更新的一条，不倒回去补')
}
{
  const w = await chat('flaky')
  w.crash()
  await sleep(1100)
  w.away('过一会儿才翻到的')
  w.fail = new Error('8 秒没回')
  await w.boot()
  await until(() => w.asked === 1)
  await w.live('正好说了一句')
  const live = await w.next(1)
  ok(live.includes('正好说了一句') && !live.includes('过一会儿才翻到的'), 'i4 翻不到的时候不耽误当场来的')
  w.finish()
  w.fail = undefined
  ok((await w.next(2, 4000)).includes('过一会儿才翻到的') && w.asked === 2, 'i5 只是没回话的，过一会儿再翻')
  w.finish()
  ok(await quiet(w, 2) && count(w, '正好说了一句') === 1, 'i6 当场给过的那句不再从记录里翻出来')
}
{
  const w = await chat('owed')
  w.crash()
  await sleep(1100)
  w.away('一直没翻到的')
  w.fail = new Error('8 秒没回')
  await w.boot()
  await until(() => w.asked === 1)
  await sleep(1100)
  await w.live('当场说的')
  await w.next(1)
  await w.reply('先答这句')
  await sleep(1100)
  w.crash()
  w.fail = undefined
  await w.boot()
  const t = await w.next(2)
  ok(t.includes('一直没翻到的') && !t.includes('当场说的'), 'i7 上次一直没翻成：她后来答过别的，这一条也还欠着，再起来补上')
  await w.reply()
  ok(await quiet(w, 2) && w.last().owed === undefined, 'i8 补上了就不欠了')
}
{
  const w = await chat('brief')
  w.crash()
  await sleep(1100)
  w.away('还没翻就关了的')
  await w.boot()
  w.history.push(qqSays(SELF, '早。', now() + 1)) // 她自己先说了一句，不是答它
  w.crash()
  ok(w.asked === 0, 'i9 刚起来，还没去翻就断了')
  await sleep(2100)
  await w.boot()
  ok((await w.next(1)).includes('还没翻就关了的') && await quiet(w, 1), 'i10 再起来照样补上')
}
{
  const slow = new Error('timed out after 8000ms')
  const no = new Error('OneBot action failed (retcode 1200): 编的')
  const real = globalThis.setTimeout
  for (const [name, what, fails, asked, given] of [
    ['no-reply', 'i11 四回都没回话，头一回说不行：还没到五回，接着翻', [slow, slow, slow, slow, no], 6, 1],
    ['not-in-a-row', 'i12 说不行中间隔着一回没回话：重新数，接着翻', [no, no, no, no, slow, no], 7, 1],
    ['says-no', 'i13 连着五回说不行：不再翻', [no, no, no, no, no], 5, 0],
  ]) {
    const w = await chat(name)
    w.crash()
    await sleep(1100)
    w.away('关着时说的')
    w.fails = [...fails]
    globalThis.setTimeout = (fn, ms = 0, ...a) => real(fn, ms >= 1000 ? ms / 20 : ms, ...a) // 越等越久的那几回跑快一点
    await w.boot()
    await until(() => w.asked === asked && w.prompts.length === given, 8000)
    await sleep(500)
    globalThis.setTimeout = real
    ok(w.asked === asked && count(w, '关着时说的') === given, `${what}（问了 ${w.asked} 回，给了 ${count(w, '关着时说的')} 次）`)
  }
}
{
  const w = await chat('refused')
  w.crash()
  await sleep(1100)
  w.away('宿主先没收下')
  w.refuse = true
  await w.boot()
  await until(() => w.asked === 1)
  await sleep(300)
  ok(w.prompts.length === 0 && w.last().open.length === 1, 'j1 没交进去：还记着没管完')
  w.refuse = false
  ok((await w.next(1, 4000)).includes('宿主先没收下'), 'j2 过一会儿再交')
  await w.reply()
  ok(await quiet(w, 1) && w.last().open.length === 0, 'j3 交进去了就记成管过')
}

{
  const w = await chat('off')
  const sw = join(w.m.stateDir, 'local-bridge.missed.json')
  w.crash()
  await sleep(1100)
  w.away('关掉时来的')
  writeFileSync(sw, '{"on":false}')
  await w.boot()
  ok(await quiet(w, 0) && w.asked === 0, 'k1 关掉就不翻')
  await w.live('照常说话')
  await w.next(1)
  await w.reply()
  w.crash()
  writeFileSync(sw, '{"on":true}')
  await w.boot()
  ok(await quiet(w, 1), 'k2 关着时也一直记着管到哪儿：再打开不会把答过的翻出来')
  w.crash()
  await sleep(1100)
  w.away('写坏了开关')
  writeFileSync(sw, '{"on":')
  await w.boot()
  ok(await quiet(w, 1), 'k3 开关写坏了当成关')
}
{
  const w = await chat('off-quiet')
  const sw = join(w.m.stateDir, 'local-bridge.missed.json')
  w.crash()
  await sleep(1100)
  w.away('关着开关时来的')
  writeFileSync(sw, '{"on":false}')
  await w.boot()
  await until(() => JSON.parse(readFileSync(w.m.statusFile, 'utf8')).missed.state === 'off') // 这一回主人一句都没说
  w.crash()
  await sleep(2100)
  w.away('那以后来的')
  writeFileSync(sw, '{"on":true}')
  await w.boot()
  const t = await w.next(1)
  ok(t.includes('那以后来的') && !t.includes('关着开关时来的'), 'k4 关着的那一回主人没开口：再打开也不会把那阵的翻出来')
  await w.reply()
  w.crash()
  await sleep(1100)
  w.away('又一回')
  writeFileSync(sw, '{"on":true,"note":"多写了一样"}')
  await w.boot()
  ok((await w.next(2)).includes('又一回'), 'k5 开关里多写了别的也算开')
}

{
  const w = await chat('guest')
  await w.live('来客说的', GUEST)
  await w.next(1)
  ok(!w.last().done.length && !w.last().open.length, 'l1 来客的私聊不记')
  w.finish()
  w.crash()
  await sleep(1100)
  w.away('来客关着时说的', now(), GUEST)
  await w.boot()
  ok(await quiet(w, 1) && String(w.lastAsk?.user_id) === OWNER, 'l2 来客的不补，也不去翻他的')
}

{
  // 中间有几天是旧版在跑：没人记，可是答过
  const w = await chat('downgraded')
  w.crash()
  w.since(now() - 20 * hour)
  w.away('旧版答过的', now() - 10 * hour)
  w.away('旧版的回话', now() - 10 * hour + 60, SELF)
  w.away('后来关着时说的', now() - hour)
  await w.boot()
  const t = await w.next(1)
  ok(t.includes('后来关着时说的') && !t.includes('旧版答过的'), 'm1 她回过话的那之前不算落下的')
}

{
  const w = await chat('idle')
  w.crash()
  await sleep(1100)
  w.away('打开就该看到')
  w.still = true // 刚打开，宿主还没有会话事件，桥手里没有 onebot 的实例
  await w.boot()
  ok((await w.next(1)).includes('打开就该看到'), 'n1 刚打开、什么都没发生也补得上')
}

{
  const w = await chat('no-debounce')
  w.crash()
  await sleep(1100)
  w.away('一')
  w.away('二')
  writeFileSync(join(w.m.stateDir, 'local-bridge.debounce.json'), '{"ms":0}')
  // 防抖关着时等的是缺省的 60 秒；主人一开口就先补
  await w.boot()
  await w.live('三')
  ok(/　　一[^]*　　二/.test(await w.next(1)) && w.prompts.length <= 2, 'o1 防抖关着：补的几条还是合成一轮，在他这句前面')
  w.finish()
  ok(await quiet(w, 2) && count(w, '　　三') === 1, 'o2 这一句照常单独给')
}

{
  const w = await chat('broken')
  w.crash()
  await sleep(1100)
  w.away('[会出错的]')
  w.away('好的那条')
  rec.broken = true
  await w.boot()
  ok((await w.next(1)).includes('好的那条') && count(w, '会出错的') === 0, 'p1 有一条没处理成，不连累别的')
  await w.reply()
  rec.broken = false
  w.crash()
  await w.boot()
  const t = await w.next(2)
  ok(t.includes('[会出错的]') && !t.includes('好的那条'), 'p2 没处理成的那条下次再补')
}

{
  // 记录里有一条 onebot 认不出的（段里缺了东西，真的 onebot 会抛）
  const w = await chat('odd')
  w.crash()
  await sleep(1100)
  w.away('缺了东西的')
  w.away('好好的一句')
  const run = rec.normalize
  rec.normalize = (ev) => { if (ev.raw_message === '缺了东西的') throw new TypeError('编的：认不出'); return run(ev) }
  await w.boot()
  const t = await w.next(1)
  ok(t.includes('好好的一句') && !t.includes('斜杠命令'), 'p3 有一条认不出：别的照样补，也不把它说成斜杠命令')
  await w.reply()
  w.crash()
  await w.boot()
  ok(await quiet(w, 1), 'p4 认不出的不再翻，别的也不重')
  rec.normalize = run
}

{
  // 本机的钟比 QQ 快一分半：她起来以后说的，时间看着还在起来以前
  const w = await chat('fast-clock')
  const slow = now() - 90
  w.crash()
  w.since(now() - hour)
  w.away('关着时说的一句', slow - 30)
  w.fail = new Error('8 秒没回')
  await w.boot()
  await until(() => w.asked === 1)
  w.history.push(qqSays(SELF, '（接着答上次那句）', slow))
  w.fail = undefined
  ok((await w.next(1, 4000)).includes('关着时说的一句'), 'r1 她起来以后先开过口，本机的钟快一点：漏掉的不当成答过了')
}

{
  // onebot 自己开着连发合并时，几条只剩最后一条的编号
  const w = await chat('merged')
  w.crash()
  await w.boot()
  const [a, b] = [qqSays(OWNER, '合在一起的上半句'), qqSays(OWNER, '下半句')]
  w.history.push(a, b)
  const run = rec.normalize
  rec.normalize = (ev) => (ev === a ? null : ev === b ? { ...run(b), text: '合在一起的上半句\n下半句' } : run(ev))
  await w.qq.handleInbound(a)
  await w.qq.handleInbound(b)
  rec.normalize = run
  ok((await w.next(1)).includes('上半句'), 'q0 合成一条收到')
  await w.reply()
  w.crash()
  await w.boot()
  ok(await quiet(w, 1), 'q1 被合进去的那条不当成落下的')
}
done(root)
