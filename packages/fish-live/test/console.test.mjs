import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { createArchive, createTally } from '../archive.mjs'
import { createIntake } from '../bili.mjs'
import { createRundown } from '../rundown.mjs'
import { createShow } from '../show.mjs'
import { createTrace } from '../trace.mjs'
import { panelHandler } from '../web.mjs'

const until = async (ok, what) => {
  for (let i = 0; i < 300; i++) { if (await ok()) return; await delay(10) }
  assert.fail('等不到：' + what)
}
const temp = t => {
  const dir = mkdtempSync(join(tmpdir(), 'fish-live-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function sessions() {
  const got = []
  let hear
  const trace = createTrace({ on: (_name, fn) => { hear = fn; return () => { hear = undefined } } }, e => got.push(e), () => 5)
  const event = (type, data = {}, id = 's') => hear({ id }, { type, data })
  const from = rpcId => event('user/message', { content: [{ type: 'text', text: '递的话' }], source: { rpcId } })
  const answer = (text = '答') => event('assistant/message', { message: { content: [{ type: 'reasoning', text: '想' }, { type: 'text', text }] }, usage: { inputTokens: 10, cacheReadTokens: 90, outputTokens: 5 } })
  return { got, trace, event, from, answer }
}

test('后台记录：只记我们递话的那几轮，主人的私聊一个字也不记', () => {
  const { got, trace, event, from, answer } = sessions()
  trace.watch('s', 'talk')
  event('request/header', { header: { config: { model: 'm1' } } })
  event('request/context', { model: 'm1', contextWindow: 1000 })
  // 主人自己说话、群里来的话
  for (const id of ['desk-1', 'sys-im-qq-1-1-m']) {
    event('turn/start'); from(id); event('step/start'); answer('私事')
    event('tool/call', { callId: 'a', name: 'read', arguments: '{}' }); event('tool/result', { message: { toolCallId: 'a', content: '私事' } })
    event('turn/end', { reason: { kind: 'aborted' } })
  }
  // 人说的、没有编号的，也不记
  event('turn/start'); from('fish-live-1'); event('user/message', { content: '私事', source: { kind: 'user' } }); event('step/start'); answer()
  event('turn/end', { reason: { kind: 'aborted' } })
  // 没有被看着的会话
  event('turn/start', {}, '别的'); event('user/message', { source: { rpcId: 'fish-live-1' } }, '别的'); event('assistant/message', { message: { content: '私事' } }, '别的')
  assert.deepEqual(got, [])

  event('turn/start'); from('sys-im-live-1-1-m'); from(undefined); event('step/start'); answer()
  event('tool/call', { callId: 'b', name: 'mc_do', arguments: '{"task":"砍树"}' })
  event('tool/result', { message: { toolCallId: 'b', content: [{ type: 'text', text: '没去做：现在没在玩' }] } })
  assert.deepEqual(got.map(e => e.type), ['step', 'tool'])
  assert.deepEqual(got[0], { type: 'step', lane: 'talk', model: 'm1', window: 1000, ms: 0, text: '答', think: '想', in: 100, cached: 90, out: 5 })
  assert.deepEqual([got[1].name, got[1].ok], ['mc_do', false])
  // 主人中途插进来一句：从这里起不记
  from('desk-2'); event('step/start'); answer('私事'); event('turn/end', { reason: { kind: 'aborted' } })
  assert.equal(got.length, 2)
  // 主人的那一轮里后来才混进弹幕，也不记
  event('turn/start'); from('desk-3'); from('sys-im-live-1-2-m'); answer('私事'); event('turn/end', { reason: { kind: 'completed' } })
  assert.equal(got.length, 2)
})

test('后台记录：游戏那面连递的话一起记，没答完也记', () => {
  const { got, trace, event, from } = sessions()
  trace.watch('g', 'game')
  event('turn/start', {}, 'g')
  event('user/message', { content: '游戏里发生的事', source: { rpcId: 'fish-live-9' } }, 'g')
  event('turn/end', { reason: { kind: 'error' } }, 'g')
  assert.deepEqual(got, [{ type: 'ask', lane: 'game', text: '游戏里发生的事' }, { type: 'fail', lane: 'game', text: 'error' }])
  from('fish-live-10')
  assert.equal(got.length, 2)
})

const at = s => new Date(1_700_000_000_000 + s * 1000).toISOString()
test('统计：时长、观众、冷场、用量、工具；假弹幕不算观众', () => {
  const { add, stats: s } = createTally()
  for (const e of [
    { at: at(0), type: 'start' },
    { at: at(1), type: 'ask', lane: 'talk', turn: 1 },
    { at: at(4), type: 'say', text: '大家好', turn: 1, firstMs: 300 },
    { at: at(5), type: 'say', text: '嗯', turn: 1 },
    { at: at(10), type: 'event', kind: 'chat', user: '__proto__', text: '你好' },
    { at: at(11), type: 'event', kind: 'sc', user: '甲', text: '加油', yuan: 30 },
    { at: at(12), type: 'event', kind: 'chat', user: '乙', text: '假的', fake: true },
    { at: at(12), type: 'event', kind: 'sc', user: '乙', text: '假的', yuan: 30, fake: true },
    { at: at(65), type: 'say', text: '好久没说话' },
    { at: at(66), type: 'step', lane: 'talk', in: 100, cached: 90, out: 5, ms: 10 },
    { at: at(67), type: 'tool', lane: 'game', name: 'execute', ms: 5, ok: false },
    { at: at(70), type: 'mute' }, { at: at(200), type: 'resume' }, { at: at(201), type: 'stop' },
  ]) add(e)
  assert.deepEqual([s.said, s.chars, s.fake, s.fakeChat, s.yuan, s.reply, s.first], [3, 9, 2, 1, 30, [3000], [300]])
  assert.deepEqual(Object.keys(s.people), ['__proto__', '甲'])
  assert.equal({}.chat, undefined)
  assert.deepEqual(s.silences, [{ at: at(5), ms: 60_000 }]) // 闭嘴那段不算冷场
  assert.deepEqual({ ...s.minutes }, { 0: [2, 2], 1: [1, 0] })
  assert.deepEqual([s.use.talk.cached, s.tools.execute.failed], [90, 1])
})

test('场次：列出、翻页、搜索、改名、录音只留最近几场；以前的场记也认', async t => {
  const dir = temp(t)
  const shows = join(dir, 'shows')
  mkdirSync(shows)
  const old = '2025-01-01T00-00-00-000Z'
  writeFileSync(join(shows, old + '.jsonl'), [{ at: at(0), type: 'start' }, { at: at(9), type: 'say', text: '老场记' }].map(e => JSON.stringify(e)).join('\n') + '\n{"at":"半截')
  mkdirSync(join(shows, old))
  writeFileSync(join(shows, old, '1.wav'), 'x')
  const a = createArchive(dir, { keepSounds: 1 })
  const id = a.begin('  今晚\n挖矿 ')
  assert.ok(!existsSync(join(shows, old))) // 录音删了，场记还在
  a.add({ type: 'start' })
  for (let i = 0; i < 900; i++) a.add({ type: 'say', text: '第' + i + '句', n: String(i) })
  await a.keep('7', Buffer.alloc(4), 24_000)
  assert.deepEqual((await a.list()).map(s => [s.title, s.live, s.said]), [['今晚 挖矿', true, 900], ['直播', false, 1]])
  const last = await a.feed(id)
  assert.deepEqual([last.total, last.entries.length, last.entries.at(-1).text], [901, 400, '第899句'])
  assert.equal((await a.feed(id, { before: last.entries[0].i })).entries.at(-1).i, last.entries[0].i - 1)
  assert.deepEqual((await a.feed(id, { before: 0 })).entries, [])
  assert.equal((await a.feed(id, { after: 900 })).entries.length, 1)
  assert.deepEqual((await a.find(id, '第77')).total, 11)
  assert.deepEqual([a.sounds(id), (await a.sound(id, '7')).length, await a.sound(id, '8')], [['7'], 48, undefined])
  await a.end()
  await a.rename(old, '第一场')
  await a.rename(id, '挖矿那场')
  // 换一份来读，统计和名字都从盘上来
  const b = createArchive(dir)
  assert.deepEqual((await b.list()).map(s => [s.title, s.said]), [['挖矿那场', 900], ['第一场', 1]])
  assert.equal((await b.review(id)).previous.title, '第一场')
  for (const bad of ['../../x', undefined, 'x']) await assert.rejects(b.feed(bad), /没有这一场/)
})

test('流程单：开播用那时的一份，往下走，到点只催一次', t => {
  let clock = 0
  const dir = temp(t)
  const r = createRundown(dir, { now: () => clock })
  assert.equal(r.begin(), false)
  r.save([{ title: '开场', minutes: 5 }, { title: '' }, { title: '收尾', note: '道谢', minutes: -1 }])
  assert.equal(r.begin().title, '开场')
  r.save([])
  assert.match(r.text(), /第 1 个环节「开场」，大约 5 分钟.*进下一个环节「收尾」.*\[下一环节\]/)
  clock = 299_999
  assert.equal(r.due(), undefined)
  clock = 300_000
  assert.match(r.due(), /「开场」的时间到了/)
  assert.equal(r.due(), undefined)
  assert.equal(r.next().title, '收尾')
  assert.match(r.text(), /要讲的：道谢。这是最后一个环节/)
  assert.deepEqual([r.next(), r.go('0'), r.go(9), r.due()], [undefined, undefined, undefined, undefined])
  r.end()
  assert.equal(r.next(), undefined)
})

test('进房和点赞只数数，不递给她', () => {
  const events = []
  const crowd = []
  const take = createIntake(e => events.push(e), c => crowd.push(c))
  assert.equal(take({ cmd: 'LIVE_OPEN_PLATFORM_LIVE_ROOM_ENTER', data: { uname: '甲' } }), false)
  const like = { cmd: 'LIVE_OPEN_PLATFORM_LIKE', data: { msg_id: 'x', like_count: 7 } }
  take(like); take(like)
  take({ cmd: 'LIVE_OPEN_PLATFORM_SEND_GIFT', data: { uname: '乙', gift_name: '花', gift_num: 3, price: 9000, r_price: 1000, paid: true } })
  take({ cmd: 'LIVE_OPEN_PLATFORM_GUARD', data: { user_info: { uname: '丙' }, guard_level: 3, guard_num: 1, price: 198_000 } })
  assert.deepEqual(crowd, [{ enters: 1, likes: 0 }, { enters: 0, likes: 7 }])
  assert.deepEqual(events.map(e => e.yuan), [3, 198])
})

test('整场：流程单、她自己换环节、插话、替她念、准备下播，念完自己收', async t => {
  const dir = temp(t)
  const said = []
  let answer = '大家好呀大家好呀。'
  const show = createShow({}, { pace: { quietMs: 0, replyGapMs: 0 }, minSentence: 2, blocked: ['坏词'] }, dir, {
    open: async (_ctx, { on }) => ({
      id: 's', async cancel() {}, async close() {},
      async say(turn, text) { said.push(text); on.text(turn, answer); on.end(turn, 'completed') },
    }),
  })
  t.after(() => show.close())
  const owner = { signal: { aborted: false }, principal: { kind: 'owner' } }
  const panel = panelHandler(show)
  const server = createServer((req, res) => panel(req, res, owner))
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  t.after(() => { server.closeAllConnections(); server.close() })
  const url = `http://127.0.0.1:${server.address().port}/fish-live/panel/`
  const call = async (action, body) => {
    const res = await fetch(url + action, body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const data = await res.json()
    if (!res.ok) throw new Error(data.error)
    return data
  }
  for (const [path, code] of [['console/app.js', 200], ['console/style.css', 200], ['console/no.js', 404], ['console/..%2fstage.html', 404]]) assert.equal((await fetch(url + path)).status, code, path)

  await assert.rejects(call('tell', { text: '喂' }), /没在播/)
  await call('rundown', { list: [{ title: '开场' }, { title: '挖矿', note: '找钻石' }] })
  show.join((type, d) => { if (type === 'line') setTimeout(() => show.ended(d.id), 5) }, false)
  await call('start', { handoff: '今晚', confirm: true, title: '试播' })
  assert.match(said[0], /开播了[^]*第 1 个环节「开场」/)

  answer = '[下一环节]开场讲完啦，[下一环节]我们去挖矿。'
  await call('event', { user: '甲', text: '你好' })
  await until(() => said.some(x => x.includes('第 2 个环节「挖矿」')), '她换了环节')
  assert.equal(show.state().rundown.at, 1)
  await assert.rejects(call('segment', { to: 'next' }), /没有这个环节/)

  answer = '好呀好呀好呀。'
  await assert.rejects(call('speak', { text: '这句有坏词' }), /敏感词/)
  await call('speak', { text: '感谢大家的支持。' })
  await call('tell', { text: '夸夸观众' })
  await until(() => said.some(x => /直接念了："感谢大家的支持。"[^]*【导播】夸夸观众/.test(x)), '插话')

  answer = '今天就到这里，拜拜。'
  await call('wrap', { on: true })
  await until(() => said.at(-1).includes('快下播了'), '让她道别')
  await call('event', { user: '甲', text: '别走呀' }) // 道过别就不再递
  await until(() => show.state().phase === 'off', '说完自己收播')
  assert.match(said.at(-1), /快下播了/)

  const [{ id, title, rehearsal }] = await call('shows')
  assert.deepEqual([title, rehearsal], ['试播', true])
  const { entries } = await call('feed?show=' + id)
  assert.deepEqual([entries[0].type, entries.at(-1).type], ['start', 'stop'])
  assert.ok(entries.some(e => e.type === 'say' && e.by === 'owner'))
  assert.equal(entries.filter(e => e.type === 'segment').map(e => e.by).join(), 'start,her')
  const spoken = entries.filter(e => e.type === 'say')
  assert.equal(spoken.at(-1).text, answer)
  await until(async () => (await call('sounds?show=' + id)).length === spoken.length, '每句都有录音')
  assert.equal((await fetch(url + `sound?show=${id}&n=${spoken[0].n}`)).headers.get('content-type'), 'audio/wav')
  assert.equal((await fetch(url + `sound?show=${id}&n=..`)).status, 404)
  assert.equal((await call(`find?show=${id}&q=${encodeURIComponent('拜拜')}`)).total, 1)
  assert.ok((await call('review?show=' + id)).stats.reply.length >= 1)
  assert.deepEqual(await call('viewers'), []) // 假弹幕不算
  await assert.rejects(call('feed?show=../x'), /没有这一场/)
  assert.ok(readdirSync(join(dir, 'shows')).includes(id))
})
