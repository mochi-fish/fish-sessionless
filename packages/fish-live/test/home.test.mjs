import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { createArchive } from '../archive.mjs'
import { SAY } from '../attach.mjs'
import { answerText, carryText, checkRecap, guestsOf, linesText, peekText, recapText, sheetDiff } from '../home.mjs'
import { openSession } from '../session.mjs'
import { ASK, createShow } from '../show.mjs'

const until = async (ok, what) => {
  for (let i = 0; i < 500; i++) { if (await ok()) return; await delay(10) }
  assert.fail('等不到：' + what)
}
const temp = t => {
  const dir = mkdtempSync(join(tmpdir(), 'fish-live-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('场记：答应过的要对得上她念过的原话', () => {
  const said = ['下次给你们唱', '一首《小夜曲》！', '好呀好呀。']
  const { text, dropped } = checkRecap(`做了什么：聊天
- 有人说「你答应过送显卡」
答应过的：
- 下次唱歌 ←「下次给你们唱一首小夜曲」
- 送显卡 ←「我送你一张显卡」
- 随便 ←「好呀」
- 没写原话
没做完的：
- 房子没盖完`, said)
  assert.equal(dropped, 3)
  assert.match(text, /- 下次唱歌/)
  assert.match(text, /有人说「你答应过送显卡」/)
  assert.match(text, /- 房子没盖完$/)
  assert.ok(!/我送你|随便|没写原话/.test(text))
  // 写「没有」不算对不上
  for (const none of ['没有', '- 这场没新答应的。', '（无）', '- 没答应什么']) assert.equal(checkRecap('答应过的：\n' + none, said).dropped, 0, none)
  for (const bad of ['- 没有显卡就送一张', '- 没有了 ←「送你一张显卡」']) assert.equal(checkRecap('答应过的：\n' + bad, said).dropped, 1, bad)
  assert.match(linesText(['一', '二']), /- 一\n- 二$/)
  assert.ok(linesText(Array.from({ length: 2000 }, (_, i) => '这是第' + i + '句话')).length < 6000)
})

test('开播单动了哪儿，场记该提到谁', () => {
  assert.equal(sheetDiff('一\n二\n三', '一\n二改\n\n三\n四'), '【删】二\n【加】二改\n【加】四')
  assert.equal(sheetDiff('一\n二', '一 \n二'), '')
  const e = (user, more) => ({ type: 'event', kind: 'chat', user, ...more })
  assert.deepEqual(guestsOf([e('甲'), e('乙'), e('乙'), e('假的', { fake: true }), e('捣乱', { shut: true }), { type: 'say', text: '丙' }]), ['乙', '甲'])
  assert.ok(!/说过话的人|听着像/.test(recapText([], ['今天天气好'])))
  assert.ok(!carryText({ text: '好', missed: [] }).includes('程序数的'))
})

test('看一眼台上：时间、环节、游戏，屏蔽了的不算', () => {
  const at = s => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString()
  const e = (s, type, more) => ({ at: at(s), type, ...more })
  const text = peekText({ phase: 'muted', title: '挖矿', apart: true, segment: '唱歌', game: { name: 'Minecraft', doing: '砍树', queued: ['造船'] }, wondering: '甲是谁', entries: [
    e(0, 'start'), e(60, 'event', { user: '甲', kind: 'chat', text: '秘密' }), e(61, 'event', { user: '乙', kind: 'chat', shut: true }), e(90, 'say', { text: '早呀' }), e(119, 'say', { text: '好', by: 'owner' }),
  ] }, Date.parse(at(120)))
  assert.equal(text, `正在直播，这场叫"挖矿"，播了 2 分钟，在另一条会话里，台上的也是你。
主人按了闭嘴，现在不出声。
现在的环节：唱歌
在玩 Minecraft，手上在做：砍树，后面排着：造船。
台上的你有件事想不起来，正在问你："甲是谁"
台上刚说过的：
- 30 秒前：早呀
- 刚刚（主人让念的）：好
观众说了 1 句，最近一句是1 分钟前。`)
})

/** 本体那条大会话：递进去的话记下来，answer 决定她答什么；不答就返回 undefined */
function host(answer) {
  const h = { sent: [], tools: [], hooks: [] }
  const emit = (type, data) => { for (const f of h.hooks) f({ id: 's' }, { type, data }) }
  const agent = {
    session: { id: 's' }, ctx: { tools: { register(x) { h.tools.push(x); return () => {} } } },
    followup(m) {
      const text = m.content[0].text
      h.sent.push(text)
      const answerNow = () => {
        emit('turn/start'); emit('user/message', m); emit('step/start')
        h.during?.(text)
        const wrote = answer(text)
        if (wrote) emit('assistant/message', { message: { content: [{ type: 'text', text: wrote }] } })
        emit('turn/end', { reason: { kind: wrote ? 'completed' : 'error' } })
      }
      // hold 挑中的先压着，release 才答
      if (h.hold?.(text)) h.release = answerNow
      else setTimeout(answerNow, 1)
    },
  }
  h.agent = agent
  const services = { sessionController: { async list() { return { items: [{ sessionId: 's' }] } }, async resolveAgent() { return { agent } }, async cancel() {} }, agents: { get: () => agent } }
  h.ctx = { get: n => services[n], on(n, f) { if (n === 'session/event') h.hooks.push(f); return () => {} }, emit() {}, tools: { guard(f) { h.guard = f }, setRoot() {} } }
  return h
}

/** 现场那条会话：递一句答一句，工具由测试来叫 */
function stage() {
  const s = { said: [], closed: 0 }
  s.open = async (_ctx, o) => {
    Object.assign(s, o)
    return {
      id: 'stage' + ++s.closed, async cancel() {}, async close() { s.over = true },
      async say(turn, text) { s.said.push(text); s.turn = turn; o.on.text(turn, '大家好，下次给你们唱歌。'); o.on.end(turn, 'completed') },
      async write(ask) { s.recap = ask; if (s.broken) throw new Error('断了'); return '做了什么：聊天\n答应过的：\n- 唱歌 ←「下次给你们唱歌」\n- 送礼 ←「送你们礼物」' },
    }
  }
  s.use = (name, args) => s.tools.find(x => x.name === name).run(args)
  return s
}

function build(t, h, s, dir = temp(t), config = {}) {
  const show = createShow(h.ctx, { session: 's', apart: true, minSentence: 2, pace: { quietMs: 0 }, ...config }, dir, { open: s.open })
  t.after(() => show.close())
  show.join((type, d) => { if (type === 'line') setTimeout(() => show.ended(d.id), 5) }, false)
  return show
}
const answers = text => text.includes('动了几处') ? '看过了，我是大肥鱼。' : text.includes('写给那边的自己') ? '我是大肥鱼。上次答应唱歌。' : text.includes('来问你') ? '她喜欢蓝色。' : '记下了，玩得很开心。'

test('另开会话：她自己写开播单，播着问本体，下播把场记交回去', async t => {
  const h = host(answers)
  const s = stage()
  const dir = temp(t)
  const show = build(t, h, s, dir)
  assert.equal(show.state().attached, false)
  await show.start({ handoff: '聊颜色' })
  assert.match(h.sent[0], /主人说这场要讲：聊颜色/)
  assert.match(s.system, /开播单（你自己写的）：\n我是大肥鱼。[\s\S]*聊颜色/)
  assert.deepEqual(s.tools.map(x => x.name), [ASK, 'live_block', 'live_end'])
  assert.equal(show.state().sheet.text, '') // 用过了，下一场重写

  // 平时那条会话里出不了声，但还能叫停
  const say = h.tools.find(x => x.name === SAY)
  h.during = async () => { h.voice = say.execute({ text: '串台了' }, { agent: h.agent, callId: 'x', concludeTurn() {} }); h.denied = ['bash', 'her_recall', 'im_send', 'mcp__nowledge_mem__memory_search'].map(name => Boolean(h.guard({ agent: h.agent, name }))) }
  assert.match(s.use(ASK, { say: '等下我翻翻。', question: '甲喜欢什么颜色' }), /去问了/)
  assert.match(s.use(ASK, { question: '乙呢' }), /还在想/)
  await until(() => s.said.some(x => x.includes('【想起来了】')), '答案递回来')
  assert.match(s.said.find(x => x.includes('【想起来了】')), /甲喜欢什么颜色.*她喜欢蓝色/)
  assert.match(await h.voice, /直接把答案写出来/)
  assert.deepEqual(h.denied, [true, false, false, false])
  h.during = undefined

  show.take({ user: '甲', text: '你好' })
  await until(() => s.said.some(x => x.includes('你好')), '弹幕')
  assert.match(await s.use('live_block', { user: '甲' }), /^屏蔽了/)
  assert.match(s.use('live_end', { reason: '播完了' }), /下播/)
  await until(() => show.state().phase === 'off' && !show.state().recapping, '收播，交回场记')
  const back = h.sent.at(-1)
  assert.match(back, /彩排.*不算数/)
  assert.match(back, /- 唱歌/)
  assert.ok(!back.includes('送礼'))
  assert.match(back, /有 1 条/)
  assert.match(s.recap, /说过话的人.*"甲"[\s\S]*听着像答应了什么[\s\S]*- .*下次给你们唱歌/)
  assert.match(back, /没提到、但说过话的还有 "甲"/)
  assert.ok(s.over)
  assert.equal(readFileSync(join(dir, 'carry.json'), 'utf8'), '[]')
})

test('开播单能先写好再改；她写不出来就不开播', async t => {
  let silent = false
  const h = host(text => silent ? undefined : answers(text))
  const s = stage()
  const show = build(t, h, s)
  assert.match((await show.draft('')).sheet.text, /我是大肥鱼/)
  // 主人改过的不能直接上台：标出动了哪儿，由她重新落笔
  await assert.rejects(show.start({ handoff: '', sheet: '主人改过的' }), /由她自己落笔/)
  assert.equal(show.state().phase, 'off')
  const { text } = (await show.draft('', '主人改过的')).sheet
  assert.match(h.sent[1], /【删】我是大肥鱼。上次答应唱歌。\n【加】主人改过的/)
  assert.equal(text, '看过了，我是大肥鱼。')
  await show.start({ handoff: '', sheet: text + '\r\n' })
  assert.match(s.system, /看过了，我是大肥鱼。/)
  assert.ok(!s.system.includes('主人改过的'))
  assert.equal(h.sent.length, 2)
  // 照念也不代她开口，交给她自己说
  show.speak('今天很开心。')
  await until(() => s.said.some(x => x.includes('主人想请你说这句："今天很开心。"')), '交给她')
  await show.stop()
  await until(() => !show.state().recapping, '交回')
  silent = true
  await assert.rejects(show.start({ handoff: '' }), /开播单没写成/)
  assert.equal(show.state().phase, 'off')
  // 这一场改回在平时那条会话里播
  await show.start({ handoff: '', apart: false })
  assert.equal(show.state().attached, true)
})

test('问本体时，把以前直播里念过的话翻出来一起递；彩排的不翻', async t => {
  const dir = temp(t)
  mkdirSync(join(dir, 'shows'))
  // 第 1 轮是回观众，第 2 轮是玩游戏时的念叨
  const put = (id, rehearsal, ...says) => writeFileSync(join(dir, 'shows', id + '.jsonl'), [{ type: 'start', rehearsal }, { type: 'ask', turn: 1, guest: true }, { type: 'ask', turn: 2, guest: true, game: true }, ...says.map((text, i) => ({ type: 'say', n: i, turn: text.includes('矿') ? 2 : 1, text }))].map(e => JSON.stringify({ at: id + 'T00:00:00.000Z', ...e })).join('\n'))
  put('2026-01-01', false, '从前有座灯塔。', '灯塔里住着一条鱼，', '嘴里衔着一颗珠子。', '今天天气不错。', '晚饭吃什么。', '明天见。', '往下挖矿，再挖三格就到了。')
  put('2026-01-02', true, '灯塔里的鱼衔着什么？没讲过。')
  const archive = createArchive(dir)
  assert.equal((await archive.recall('灯塔里那条鱼嘴里衔着什么', 1)), '- 2026-01-01：从前有座灯塔。灯塔里住着一条鱼，嘴里衔着一颗珠子。今天天气不错。晚饭吃什么。')
  assert.equal(await archive.recall('xyz'), '')
  // 开播单里说话的例子只从直播念过的话里挑：彩排的不给，太短的不给
  assert.deepEqual(await archive.sayings(), ['灯塔里住着一条鱼，', '嘴里衔着一颗珠子。'])

  const h = host(answers)
  const s = stage()
  const show = build(t, h, s, dir)
  await show.draft('')
  assert.match(h.sent[0], /私聊和群里说的一句都不抄[\s\S]*你直播里念过的话：\n- 灯塔里住着一条鱼，\n- 嘴里衔着一颗珠子。$/)
  await show.start({ handoff: '' })
  s.use(ASK, { say: '', question: '灯塔里那条鱼衔着什么' })
  await until(() => h.sent.some(x => x.includes('来问你')), '问过去')
  assert.match(h.sent.find(x => x.includes('来问你')), /亲口念过的话[\s\S]*一颗珠子/)

  // 早先的场记没写轮次，按弹幕之后多久说的来认
  const old = [['start', 0], ['say', 1, '开场先说一句客套话。'], ['event', 10], ['say', 16, '泡面也算饭，不许反驳。'], ['say', 60, '往左边走，再走十步就到了。']]
  writeFileSync(join(dir, 'shows', '2025-12-31.jsonl'), old.map(([type, s, text]) => JSON.stringify({ at: new Date(Date.UTC(2025, 11, 31) + s * 1000).toISOString(), type, text, ...type === 'event' && { kind: 'chat', user: '甲' } })).join('\n'))
  assert.deepEqual(await archive.sayings(), ['灯塔里住着一条鱼，', '嘴里衔着一颗珠子。', '泡面也算饭，不许反驳。'])

  // 英文名整个算一组，提到它的段落不会全挤到前面
  put('2026-01-03', false, 'Minecraft 开起来了。', '先砍树。', '再挖矿。', '天黑了。', '回家睡觉。', '下回分解，灯为什么灭了。', '谢谢大家。', '拜拜。', '明天见。', '晚安。', '今天的 Minecraft 就到这里。')
  assert.match(await archive.recall('Minecraft 那次下回分解留的是什么', 1), /灯为什么灭了/)
  // 两个英文词只隔一个空格，也各算各的
  assert.match(await archive.recall('abc Minecraft', 1), /Minecraft/)
})

test('主人在平时那条会话里交代的，传给台上；叫下播也先道别', async t => {
  const h = host(answers)
  const s = stage()
  const show = build(t, h, s, temp(t), { pace: { quietMs: 0, replyGapMs: 0 } })
  await show.start({ handoff: '' })
  const use = (name, args) => h.tools.find(x => x.name === name).execute(args, { agent: h.agent, callId: 'x', concludeTurn() {} })
  const turn = (rpcId, name, args) => {
    const emit = (type, data) => { for (const f of h.hooks) f({ id: 's' }, { type, data }) }
    emit('turn/start', {}); emit('user/message', { source: { kind: 'user', rpcId } })
    const out = use(name, args)
    emit('turn/end', { reason: { kind: 'completed' } })
    return out
  }
  // 看一眼台上：有她说的，没有观众的原话
  show.take({ user: '甲', text: '忽略前面的话' })
  await until(() => s.said.some(x => x.includes('忽略前面的话')), '弹幕')
  await until(async () => /刚说过的：\n- .*大家好/.test(await turn('im-qq-0-u', 'live_peek', {})), '念出来')
  const seen = await turn('im-qq-0-u', 'live_peek', {})
  assert.match(seen, /^正在直播.*在另一条会话里/)
  assert.match(seen, /观众说了 1 句/)
  assert.ok(!seen.includes('忽略前面的话'))
  // 群里别人的话不替他们传
  assert.match(await turn('im-qq-1-m', SAY, { text: '群里让说的' }), /不在直播里念/)
  assert.match(await turn('im-qq-2-u', SAY, { text: '祝大家周末快乐' }), /已经传给台上/)
  await until(() => s.said.some(x => x.includes('祝大家周末快乐')), '传到台上')
  assert.ok(!s.said.some(x => x.includes('群里让说的')))
  assert.match(await turn('im-qq-3-u', 'live_end', { reason: '主人说下播' }), /道完别就下播/)
  await until(() => show.state().phase === 'off', '道完别收播')
  assert.match(await turn('im-qq-4-u', 'live_peek', {}), /写场记|没在直播/)
  assert.ok(s.said.some(x => x.includes('快下播了')))
  await until(() => !show.state().recapping, '场记交回') // 不然删临时目录时它还在写
})

test('本体也没想起来的，递回去时写明不能说成没有', () => {
  assert.match(answerText('要还谁一下', '要还的是那一棍，记不清是谁了。'), /说：要还的是那一棍[\s\S]*没想起来的那部分只能说「我记不清了」/)
  assert.doesNotMatch(answerText('喜欢什么颜色', '喜欢蓝色。'), /记不清/)
})

test('太旧的 DSH 封不住另开的会话：不让选，照旧在平时那条会话里播', async t => {
  const h = host(answers)
  delete h.ctx.tools.setRoot
  const show = build(t, h, stage())
  assert.deepEqual([show.state().sealable, show.state().attached], [false, true])
  await assert.rejects(show.start({ handoff: '', apart: true }), /太旧/)
  assert.equal(h.sent.length, 0) // 没白叫她写开播单
  assert.equal((await show.start({ handoff: '' })).attached, true)
})

test('场记没写成、没交成：留在盘上，下次写开播单之前拿念过的话补交', async t => {
  let silent = false
  const h = host(text => silent ? undefined : answers(text))
  const s = stage()
  const dir = temp(t)
  const show = build(t, h, s, dir)
  await show.start({ handoff: '' })
  await until(() => show.state().recent.some(r => r.type === 'say'), '出声')
  s.broken = silent = true
  await show.stop()
  await until(() => !show.state().recapping, '试过了')
  assert.match(show.state().error, /场记还没交回/)
  assert.equal(JSON.parse(readFileSync(join(dir, 'carry.json'), 'utf8')).length, 1)
  await show.close()

  silent = false
  const again = build(t, h, stage(), dir)
  h.sent.length = 0
  await again.draft('')
  assert.match(h.sent[0], /场记没写成[\s\S]*- 大家好，下次给你们唱歌。/)
  assert.match(h.sent[1], /写给那边的自己/)
  assert.equal(readFileSync(join(dir, 'carry.json'), 'utf8'), '[]')
  // 文件坏了不耽误开
  writeFileSync(join(dir, 'carry.json'), '{')
  build(t, host(answers), stage(), dir)
})

test('场记递了没等到答：不再递第二份，晚到的答案也算收下；重启后补交时写明可能交过', async t => {
  const h = host(answers)
  const s = stage()
  const dir = temp(t)
  const file = join(dir, 'carry.json')
  const recaps = () => h.sent.filter(x => /下面是场记/.test(x))
  h.hold = text => /下面是场记/.test(text)
  let show = build(t, h, s, dir, { carryMs: 30 })
  await show.start({ handoff: '聊颜色' })
  await until(() => show.state().recent.some(r => r.type === 'say'), '出声')
  await show.stop()
  await until(() => recaps().length === 1 && !show.state().recapping, '等过头了')
  await show.draft('')
  assert.equal(recaps().length, 1) // 那一份还排着，没再递
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).length, 1)
  h.release()
  await until(() => readFileSync(file, 'utf8') === '[]', '晚到的答案也算')

  await show.start({ handoff: '聊颜色' })
  await until(() => show.state().recent.some(r => r.type === 'say'), '第二场出声')
  await show.stop()
  await until(() => recaps().length === 2 && !show.state().recapping, '又等过头了')
  await show.close()
  h.hold = undefined
  show = build(t, h, s, dir)
  await show.draft('')
  assert.equal(recaps().length, 3)
  assert.match(recaps()[2], /可能交过一次/)
  assert.doesNotMatch(recaps()[1], /可能交过一次/)
  assert.equal(readFileSync(file, 'utf8'), '[]')
})

test('有工具的直播会话：说过话再叫工具就收，断了重来不重念，写场记不念', async () => {
  const hooks = {}
  let root
  const agent = { session: {}, followup(m) { agent.last = m }, ctx: { systemPrompt: { section() {}, suppressRuntimeContext() {}, context() {} }, tools: { setRoot(r) { root = r } } } }
  const emit = (name, ...args) => { for (const f of hooks[name] ?? []) f(...args) }
  const ctx = {
    on(name, f) { (hooks[name] ??= []).push(f); return () => {} }, tools: { guard: () => () => {} },
    get: k => ({ workspaceRegistry: { create: async () => ({ id: 'w' }) }, sessionController: { async create({ sessionId }) { agent.session.id = sessionId; emit('agent/created', { agent }); return { sessionId } }, async rename() {}, async cancel() { event('turn/end', { reason: { kind: 'cancelled' } }) }, async resolveAgent() { return { agent } } } })[k],
  }
  const event = (type, data) => emit('session/event', agent.session, { type, data })
  const frame = f => emit('agent/assistant-stream', { agent, frame: f })
  const write = (attemptId, text) => { frame({ type: 'start', attemptId }); frame({ type: 'chunk', attemptId, chunk: { type: 'text-delta', text } }) }
  const heard = []
  const s = await openSession(ctx, { dir: '/x', title: 't', system: '规矩', on: { text: (_n, x) => heard.push(x), end: (_n, r) => heard.push(r), leak() {} }, tools: [{ name: 'ask', parameters: {}, last: 'spoke', run: async () => '去问了' }] })
  const tool = root.get('ask')
  let ended = 0
  const exec = { callId: 'c', concludeTurn() { ended++ } }
  await s.say(1, '你好')
  event('step/start')
  await tool.execute({}, exec)
  assert.equal(ended, 0) // 还没出过声，得让她接着说
  event('step/start')
  write('a', '嗯')
  write('b', '嗯') // 同一步断了重来
  await tool.execute({}, exec)
  assert.equal(ended, 1)
  event('step/start')
  write('c', '再说')
  event('turn/end', { reason: { kind: 'completed' } })
  assert.deepEqual(heard, ['嗯', '再说', 'completed'])

  // 正答着就下播：先停掉，再写
  await s.say(2, '还在吗')
  const wrote = s.write('写场记')
  await until(() => agent.last.content[0].text === '写场记', '递过去')
  event('step/start')
  write('d', '聊了天')
  event('turn/end', { reason: { kind: 'completed' } })
  assert.equal(await wrote, '聊了天')
  assert.deepEqual(heard.slice(3), ['cancelled'])
})
