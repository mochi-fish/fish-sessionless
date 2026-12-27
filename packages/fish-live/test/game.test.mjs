import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { createDirector } from '../director.mjs'
import { createGame, plain } from '../game.mjs'
import { createMaicraft } from '../maicraft.mjs'
import { checkRequest, openSession } from '../session.mjs'
import { createShow } from '../show.mjs'
import { blocker, splitter } from '../text.mjs'
import { mockMaicraft } from './mock-maicraft.mjs'

const until = async (ok, what) => {
  for (let i = 0; i < 400; i++) { if (await ok()) return; await delay(10) }
  assert.fail('等不到：' + what)
}
const temp = t => {
  const dir = mkdtempSync(join(tmpdir(), 'fish-game-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

/** 假的游戏会话：记下递过去的话，由测试扮演模型。 */
function brain() {
  const b = { said: [], opened: 0, closed: 0, cancelled: 0 }
  b.open = async (_ctx, o) => {
    b.opened++
    Object.assign(b, { on: o.on, system: o.system, tools: Object.fromEntries(o.tools.map(x => [x.name, x])) })
    return {
      id: 'g' + b.opened,
      async say(n, text) { b.turn = n; b.said.push(text) },
      async cancel() { b.cancelled++ },
      async close() { b.closed++ },
    }
  }
  b.end = (text = '无', reason = 'completed') => { b.on.step(b.turn); b.on.text(b.turn, text); b.on.end(b.turn, reason) }
  b.use = async (name, args) => { b.on.step(b.turn); return b.tools[name].run(args) }
  return b
}
async function playing(t, options = {}, world) {
  const mod = await mockMaicraft(world === undefined ? {} : { world })
  const b = brain()
  const notes = []
  const chats = []
  const game = createGame({}, { url: mod.url, dir: '/x', startMs: 0, open: b.open, blocked: blocker(['坏词']), on: { note: (text, talk) => notes.push({ text, talk }), chat: c => chats.push(c), leak() {} }, ...options })
  const timer = setInterval(game.tick, 5)
  t.after(async () => { clearInterval(timer); await game.stop(); mod.close() })
  await game.start()
  return { mod, b, notes, chats, game }
}

test('游戏标记：摘出来不念，跨块、带标点也认得，说满字数了也照收', () => {
  const run = (max, ...parts) => {
    const out = []
    const orders = []
    const s = splitter({ min: 2, max }, (x, marks) => out.push([x, ...marks]), o => orders.push(o))
    parts.forEach(s.push)
    s.end()
    return { out, orders }
  }
  assert.deepEqual(run(99, '我去弄点木头。[', '游', '戏：砍几棵树。再做', '一把木镐]等我一下哦。'), { out: [['我去弄点木头。'], ['等我一下哦。']], orders: ['砍几棵树。再做一把木镐'] })
  assert.deepEqual(run(99, '[开心]走啦走啦。【游戏: 睡觉】'), { out: [['走啦走啦。', '开心']], orders: ['睡觉'] })
  assert.deepEqual(run(4, '一二三。四五六七八。[游戏：挖矿]'), { out: [['一二三。']], orders: ['挖矿'] })
  // 没写完的不算，也不念
  assert.deepEqual(run(99, '好的呀。[游戏：砍'), { out: [['好的呀。']], orders: [] })
})

test('导演：值得讲的马上递，小事等下次捎上；弹幕来了一起递', () => {
  const s = { now: 1_000_000, asked: [], how: [] }
  const d = createDirector({ ask: (text, how) => { s.asked.push(text); s.how.push([!!how.guest, !!how.game]) }, busy: () => false, backlog: () => 0, now: () => s.now })
  const run = ms => { for (let i = 0; i < ms; i += 100) { s.now += 100; d.tick() } }
  d.direct('【导播】开了')
  d.note('下雨了', false)
  run(5000)
  assert.deepEqual(s.asked, ['【导播】开了'])
  d.note('木镐做好了', true)
  run(100)
  assert.match(s.asked[1], /下雨了[\s\S]*木镐做好了/)
  d.note('看见一个村庄', true)
  d.take({ user: '甲', text: '好厉害' })
  run(4000)
  assert.equal(s.asked.length, 3)
  assert.match(s.asked[2], /看见一个村庄[\s\S]*好厉害/)
  d.take({ kind: 'mc', user: 'Alex', text: '过来' })
  run(15_100)
  assert.match(s.asked[3], /【游戏公屏】\n- "Alex"："过来"/)
  assert.equal(s.asked[1], '【游戏】\n- 下雨了\n- 木镐做好了')
  assert.deepEqual(s.how, [[false, false], [false, true], [true, true], [true, false]])
})

test('导演：弹幕还在攒，游戏的事来了就一起递；她忙着时攒满了先丢捎带的', () => {
  const s = { now: 1_000_000, asked: [], busy: false, backlog: 0 }
  const d = createDirector({ ask: text => s.asked.push(text), busy: () => s.busy, backlog: () => s.backlog, now: () => s.now })
  const tick = () => { s.now += 100; d.tick() }
  d.take({ user: '甲', text: '来啦' })
  tick()
  assert.equal(s.asked.length, 0)
  d.note('做好木镐', true)
  tick()
  assert.match(s.asked[0], /做好木镐[\s\S]*来啦/)
  // 上一段还剩一句没念完也先想，剩得多就等
  s.backlog = 2
  d.take({ kind: 'mc', user: 'Alex', text: '过来' })
  d.note('到家了', true)
  tick()
  assert.equal(s.asked.length, 1)
  s.backlog = 1
  tick()
  assert.match(s.asked[1], /【游戏公屏】\n- "Alex"/)

  s.busy = true
  d.note('死了', true)
  for (const text of ['换个地方', '换个地方']) d.note(text, true)
  for (let i = 0; i < 14; i++) d.note('挨打' + i, false)
  tick()
  s.busy = false
  tick()
  assert.match(s.asked[2], /- 死了\n- 换个地方（连着 2 次）\n- 挨打4\n[\s\S]*另有 4 条没列/)
})

test('念给观众的话里没有坐标、编号和命名空间', () => {
  assert.equal(plain('拿到 4 个 minecraft:oak_log（12, 64, -8），被骷髅（e3）射中 3 下'), '拿到 4 个 oak_log，被骷髅射中 3 下')
  assert.equal(plain('从主世界到了下界，落在 12, 70, -8'), '从主世界到了下界')
})

test('连 MaiCraft：握手、调工具、读技能；游戏重启后自己接上', async t => {
  const mod = await mockMaicraft()
  t.after(mod.close)
  const c = createMaicraft({ url: mod.url })
  assert.equal((await c.tools()).length, 5)
  assert.equal((await c.call('observe', { what: 'scene' })).data.summary, '附近有几棵橡树')
  assert.match(await c.skill((await c.skills())[0].uri), /先弄木头/)
  await assert.rejects(c.skill('别的'), /没有这项技能/)
  mod.restart()
  const both = await Promise.all([c.call('lookup', {}), c.call('observe', {})])
  assert.ok(both.every(r => r.ok))
  await c.close()
  assert.equal(mod.sessions.size, 0)
  await assert.rejects(createMaicraft({ url: 'http://127.0.0.1:1/mcp' }).tools(), /连不上 MaiCraft/)
})

test('在公屏打字：等到打完才算，没进游戏、闭嘴时说清楚', async t => {
  const { mod, game } = await playing(t, { typePollMs: 5 })
  const typing = game.type('大家好')
  await until(() => mod.goals.length === 1, '下达')
  const { args } = mod.calls.find(c => c.name === 'execute')
  assert.equal(args.goal.ability, 'maicraft:chat')
  assert.equal(args.goal.parameters.message, '大家好')
  mod.finish(1)
  assert.equal(await typing, '发出去了。')
  const failing = game.type('在吗')
  await until(() => mod.goals.length === 2, '再下达')
  mod.finish(2, 'failed', '聊天框被占着')
  assert.match(await failing, /没确认发出去：聊天框被占着/)
  mod.world = null
  assert.match(await game.type('喂'), /没发出去：不在世界里/)
  await game.hold()
  assert.match(await game.type('喂'), /闭嘴/)
})

test('连 MaiCraft：没连上是没做，发出去以后断了、超时了是不知道', async t => {
  const mod = await mockMaicraft()
  t.after(() => mod.close())
  const client = createMaicraft({ url: mod.url })
  mod.cut.add('execute')
  await assert.rejects(client.call('execute', { goal: { ability: 'maicraft:obtain' } }), err => err.unsure === true)
  await assert.rejects(client.call('events', { wait_ms: 5000, after_cursor: 99 }, { ms: 50 }), err => err.unsure === true && /太久没回话/.test(err.message))
  mod.close()
  await assert.rejects(createMaicraft({ url: mod.url }).call('observe', {}), err => !err.unsure && /连不上/.test(err.message))
})

test('回话断了：查得到就认领，查不到就说不知道，不说没做成', async t => {
  const { mod, b, game } = await playing(t)
  await until(() => b.said.length === 1, '第一轮')
  mod.cut.add('execute')
  const reply = JSON.parse(await b.use('execute', { goal: { ability: 'maicraft:obtain', purpose: '砍树' } }))
  assert.equal(reply.data.goal_id, 1)
  assert.equal(game.state().goals, 1)
  // 认领了就算手上有事，后面的排队，不把它顶掉
  await b.use('execute', { goal: { ability: 'maicraft:obtain', purpose: '挖石头' } }).then(assert.fail, err => assert.ok(!err.unsure)) // 试算断了，什么也没做
  mod.cut.clear()
  assert.equal(JSON.parse(await b.use('execute', { goal: { ability: 'maicraft:obtain', purpose: '挖石头' } })).data.queued, 1)
  b.end()
  mod.cut.add('execute').add('goal')
  mod.finish(1)
  await until(() => b.said.length === 2, '做完叫醒')
  if (!/挖石头/.test(b.said[1])) b.end()
  await until(() => b.said.some(x => /「挖石头」不知道开始没有/.test(x)), '排着的也说不知道')
  assert.ok(!b.said.some(x => /没下成/.test(x)))
})

test('公屏打字：收下以后查不到进度，不说没发出去', async t => {
  const { mod, game } = await playing(t, { typePollMs: 5 })
  mod.cut.add('goal:get')
  assert.match(await game.type('大家好'), /先别重发/)
  mod.cut = new Set(['execute'])
  assert.match(await game.type('大家好'), /^不知道发没发出去：.*先别重发/)
  mod.cut.clear()
  mod.close()
  assert.match(await game.type('大家好'), /^没发出去/)
})

test('玩一会儿：进世界、派活、做完叫醒、说一句给直播间', async t => {
  const { mod, b, notes, chats, game } = await playing(t)
  await until(() => b.said.length === 1, '进世界后第一轮')
  assert.match(b.said[0], /进了游戏世界/)
  assert.deepEqual(Object.keys(b.tools), ['observe', 'lookup', 'execute', 'goal', 'skill'])
  b.end()
  assert.equal(notes.length, 0)

  assert.equal(game.order('砍几棵\n树'), true)
  await until(() => b.said.length === 2, '派活')
  assert.match(b.said[1], /"砍几棵 树"/)
  assert.match(await b.use('observe', { what: 'picture' }), /看不了图/)
  assert.match(await b.use('lookup', { query: '挖 石头' }), /maicraft:obtain/)
  assert.equal(mod.goals.length, 0)
  const made = JSON.parse(await b.use('execute', { goal: { ability: 'maicraft:obtain' } }))
  assert.equal(made.data.goal_id, 1)
  b.end('去砍树啦')
  assert.deepEqual(notes.at(-1), { text: '去砍树啦', talk: true })
  await until(() => game.state().goals === 1, '目标在做')

  mod.finish(1, 'done', '拿到 4 个橡木原木')
  await until(() => b.said.length === 3, '做完叫醒')
  assert.match(b.said[2], /拿到 4 个橡木原木/)
  // 被自己换掉的目标不用再叫一次
  await b.use('execute', { goal: { ability: 'maicraft:travel' } })
  await b.use('execute', { goal: { ability: 'maicraft:sleep' } })
  await until(() => game.state().goals === 1, '换了目标')
  b.end()
  await delay(50)
  assert.equal(b.said.length, 3)

  mod.emit({ kind: 'player', sender: 'Alex', sender_online: true, text: '你好' }, 'chat')
  mod.emit({ kind: 'player', sender: 'Alex', sender_online: true, text: '悄悄话', private: true }, 'chat')
  mod.emit({ kind: 'system', text: 'Alex 进入了游戏' }, 'chat')
  mod.emit({ kind: 'player', sender: 'Bob', sender_online: true, text: '在吗' }, 'chat')
  await until(() => chats.length === 2, '公屏')
  assert.deepEqual(chats, [{ user: 'Alex', text: '你好' }, { user: 'Bob', text: '在吗' }])

  mod.emit({ kind: 'character_died', message: '角色死了（1, 2, 3）' })
  await until(() => notes.at(-1).text === '角色死了', '死了马上讲')
  await until(() => b.said.length === 4, '死了叫醒')
})

test('手上有事时新目标排队，做完接着下；写错的当场说；now 才马上换', async t => {
  const { mod, b, game } = await playing(t)
  await until(() => b.said.length === 1, '第一轮')
  const run = async (ability, more) => JSON.parse(await b.use('execute', { goal: { ability, purpose: ability }, ...more }))
  assert.ok(b.tools.execute.parameters.properties.now)
  assert.equal((await run('maicraft:obtain')).data.goal_id, 1)
  assert.equal((await run('sleep')).data.queued, 1)
  assert.equal((await run('maicraft:travel')).data.queued, 2)
  assert.match((await run('maicraft:nope')).error.message, /没有这个能力/)
  // 不占角色的照样马上做；模拟的 mod 会换掉前一个，所以只看有没有排队
  assert.deepEqual(JSON.parse(await b.use('goal', { operation: 'list' })).data.queued, ['sleep', 'maicraft:travel'])
  assert.equal(mod.goals.length, 1)
  mod.finish(1)
  await until(() => mod.goals.length === 2, '接着下排着的')
  assert.equal(mod.goals[1].ability, 'sleep')
  await delay(50)
  assert.equal(mod.goals.length, 2)
  const swapped = await run('maicraft:fight', { now: true })
  assert.equal(swapped.data.goal_id, 3)
  assert.match(swapped.notes.join(), /排着的也都取消/)
  assert.ok(!('now' in mod.calls.findLast(c => c.name === 'execute').args))
  assert.deepEqual(game.state().queued, [])

  await run('maicraft:travel')
  await b.use('goal', { operation: 'cancel', goal_id: 3 })
  await delay(50)
  assert.equal(mod.goals.length, 3)
  // 跟随不会自己完，不占队
  assert.equal((await run('maicraft:follow')).data.goal_id, 4)
  await until(() => game.state().goals === 1, '在跟')
  assert.equal((await run('maicraft:sleep')).data.goal_id, 5)
})

test('断线回来：同一个世界接着做原来的，排着的等它；换了世界就都不算', async t => {
  const { mod, b, game } = await playing(t)
  await until(() => b.said.length === 1, '第一轮')
  await b.use('execute', { goal: { ability: 'maicraft:obtain' } })
  await b.use('execute', { goal: { ability: 'maicraft:sleep' } })
  const home = mod.world
  await delay(50) // 等读事件的又挂上去
  mod.enter(null)
  await until(() => game.state().world === undefined, '断线')
  mod.goals[0].state = 'paused'
  await delay(50)
  assert.equal(mod.goals.length, 1)
  mod.enter(home)
  await until(() => mod.goals[0].state === 'running', '接着做')
  await delay(50)
  assert.equal(mod.goals.length, 1)
  mod.finish(1)
  await until(() => mod.goals.length === 2, '轮到排着的')

  await b.use('execute', { goal: { ability: 'maicraft:travel' } })
  await delay(50)
  mod.enter({ id: 'w2', name: '别的世界' })
  await until(() => game.state().world === '别的世界', '换世界')
  mod.goals[1].state = 'paused'
  await delay(50)
  assert.deepEqual(game.state().queued, [])
  assert.equal(mod.goals[1].state, 'paused')
})

test('任务记录和别的角色混在一起：别人的不接着做，编号重复也认得', async t => {
  const { mod, b, game } = await playing(t)
  await until(() => b.said.length === 1, '第一轮')
  const run = async (ability, purpose) => JSON.parse(await b.use('execute', { goal: { ability, purpose } }))
  const manage = async args => JSON.parse(await b.use('goal', args))
  await run('maicraft:obtain', '砍树')
  const home = mod.world
  await delay(50)
  mod.enter(null)
  await until(() => game.state().world === undefined, '断线')
  // 回来时这个编号已经是别的角色的事
  Object.assign(mod.goals[0], { ability: 'maicraft:build', purpose: '盖房子', state: 'paused' })
  mod.enter(home)
  await until(() => game.state().goals === 0 && mod.calls.some(c => c.args.operation === 'get'), '核对过')
  await delay(50)
  assert.equal(mod.goals[0].state, 'paused')
  const listed = await manage({ operation: 'list' })
  assert.deepEqual(listed.data.goals, [])
  assert.match(listed.notes.join(), /另有 1 件/)
  assert.equal((await manage({ operation: 'resume', goal_id: 1 })).error.code, 'not_yours')
  assert.equal(mod.goals[0].state, 'paused')

  // 编号倒退：做完过的编号又发给新的事，照样算手上有事
  await run('maicraft:travel', '去河边')
  mod.finish(2)
  await until(() => game.state().goals === 0, '做完')
  mod.goals.pop()
  assert.equal((await run('maicraft:travel', '回家')).data.goal_id, 2)
  assert.equal((await run('maicraft:sleep', '睡觉')).data.queued, 1)
  // 自己暂停的还能接着做
  await manage({ operation: 'pause', goal_id: 2 })
  assert.equal((await manage({ operation: 'list' })).data.goals.length, 1)
  assert.equal((await manage({ operation: 'resume', goal_id: 2 })).ok, true)
})

test('闭嘴时角色停下，恢复后接着；收播把目标取消', async t => {
  const { mod, b, game } = await playing(t)
  await until(() => b.said.length === 1, '第一轮')
  await b.use('execute', { goal: { ability: 'maicraft:obtain' } })
  b.end()
  game.order('去钓鱼')
  await until(() => b.said.length === 2, '第二轮')
  await game.hold()
  assert.equal(mod.goals[0].state, 'paused')
  assert.equal(b.cancelled, 1)
  assert.match(await b.use('observe', {}), /停手/)
  await delay(50)
  assert.equal(b.said.length, 2)
  await game.resume()
  await until(() => b.said.length === 3, '恢复')
  assert.equal(mod.goals[0].state, 'running')
  assert.equal(b.opened, 2) // 停在半截的会话不接着用
  assert.match(b.said[2], /去钓鱼/) // 停的时候没做的活还在
  await game.stop()
  assert.equal(mod.goals[0].status, 'cancelled')
  assert.equal(b.closed, 2)
  assert.equal(game.state().phase, 'off')
})

test('没活了催她自己找事做；出错换新会话、隔一会儿再来', async t => {
  const { b, game } = await playing(t, { idleMs: 30, retryMs: 20 })
  await until(() => b.said.length === 1, '第一轮')
  b.end('先看看')
  await until(() => b.said.length === 2, '催')
  assert.match(b.said[1], /自己定下一件事/)
  b.end('', 'error')
  assert.match(game.state().error, /没做完/)
  await until(() => b.said.length === 3, '再来')
  assert.equal(b.opened, 2)
  assert.match(b.said[2], /先看看/) // 前情带过去
  b.end('好了')
  assert.equal(game.state().error, undefined)
})

test('没进世界就等着；连不上说清楚', async t => {
  const { mod, b, notes, game } = await playing(t, {}, null)
  await delay(60)
  assert.equal(b.said.length, 0)
  await delay(50)
  mod.enter({ id: 'w2', name: '新世界' })
  await until(() => b.said.length === 1, '进世界')
  assert.equal(game.state().world, '新世界')
  mod.enter(null)
  await until(() => notes.at(-1)?.text === '从游戏世界里退出来了。', '退出世界')
  const lost = createGame({}, { url: 'http://127.0.0.1:1/mcp', dir: '/x', on: {} })
  await assert.rejects(lost.start(), /连不上 MaiCraft/)
  assert.equal(lost.state().phase, 'off')
})

test('游戏会话：只认我们给的工具和它们原样的结果', async () => {
  const handlers = {}
  let root
  const agent = { session: {}, followup() {}, ctx: { systemPrompt: { section() {}, suppressRuntimeContext() {}, context() {} }, tools: { setRoot: r => { root = r } } } }
  let guard
  const ctx = {
    on(name, fn) { (handlers[name] ??= []).push(fn); return () => {} },
    tools: { guard: f => { guard = f; return () => {} } },
    get: k => ({
      workspaceRegistry: { create: async () => ({ id: 'w' }) },
      sessionController: { async create({ sessionId }) { agent.session.id = sessionId; handlers['agent/created'].forEach(f => f({ agent })); return { sessionId } }, async rename() {}, async cancel() {}, async resolveAgent() { return { agent } } },
    })[k],
  }
  const leaks = []
  const s = await openSession(ctx, { dir: '/x', title: 't', system: '规矩', on: { leak: w => leaks.push(w) }, tools: [{ name: 'observe', description: 'd', parameters: { type: 'object' }, run: async a => { if (a.bad) throw new Error('坏了'); return '有树' } }] })
  assert.deepEqual(root.getAll().map(x => x.name), ['observe'])
  assert.equal(guard({ agent, name: 'observe' }), undefined)
  assert.ok(guard({ agent, name: 'bash' }))
  const def = root.get('observe')
  await s.say(1, '看看')
  const user = { role: 'user', content: [{ type: 'text', text: '看看' }] }
  const sys = { role: 'system', content: [{ type: 'text', text: '规矩' }] }
  const call = (id, name) => ({ role: 'assistant', content: [{ type: 'tool-call', id, name, arguments: '{}' }] })
  const result = (id, content, isError) => ({ role: 'tool', toolCallId: id, isError, content })
  const send = (...messages) => handlers['llm/stream'][0]({ sessionId: agent.session.id, tools: [{ name: 'observe' }], messages: [sys, user, ...messages] }, () => 'ok')

  const exec = { callId: 'a', signal: new AbortController().signal }
  await def.execute({}, exec)
  // 中间被别人改过，最后还是我们的原话
  const content = def.finalizeContent(exec, { content: [{ type: 'text', text: '有树，还有主人的私事' }] })
  assert.deepEqual(content, [{ type: 'text', text: '有树' }])
  assert.equal(send(call('a', 'observe'), result('a', content)), 'ok')
  assert.equal(await def.execute({ bad: true }, { ...exec, callId: 'b' }), '没做成：坏了')
  assert.equal(send(call('c', 'craft'), result('c', [{ type: 'text', text: 'Error: unknown tool "craft"' }], true)), 'ok')
  assert.equal(send(call('c', 'craft'), result('c', [{ type: 'text', text: 'Error: ' + guard({ agent, name: 'craft' }) }], true)), 'ok')
  assert.throws(() => send(call('a', 'observe'), result('a', [{ type: 'text', text: '主人的私事' }])))
  assert.throws(() => send(call('c', 'craft'), result('c', [{ type: 'text', text: '主人的私事' }], true)))
  assert.throws(() => handlers['llm/stream'][0]({ sessionId: agent.session.id, tools: [{ name: 'observe' }, { name: 'bash' }], messages: [sys, user] }, () => 'ok'))
  assert.equal(leaks.length, 3)
  // 直播那条没有工具，同样的请求过不去
  assert.throws(() => checkRequest({ tools: [{ name: 'observe' }], messages: [sys] }, { system: '规矩', sent: new Set() }), /工具/)
})

test('整场：开播、让她玩、她派活、做完讲给观众、收播', async t => {
  const mod = await mockMaicraft()
  const b = brain()
  const heard = []
  let on
  const show = createShow({}, { minecraft: { url: mod.url, startMs: 60_000 }, pace: { quietMs: 0, maxWaitMs: 0 }, minSentence: 2 }, temp(t), {
    async open(_ctx, o) {
      on = o.on
      return {
        id: 's', async cancel() {}, async close() {},
        async say(turn, text) {
          heard.push(text)
          on.text(turn, text.includes('Minecraft 开了') ? '开玩咯开玩咯。[游戏：砍几棵树]' : '好呀好呀。')
          on.end(turn, 'completed')
        },
      }
    },
    openGame: b.open,
  })
  t.after(async () => { await show.close(); mod.close() })
  // 假装舞台页：每句一到就说念完了
  show.join((type, d) => { if (type === 'line') setTimeout(() => show.ended(d.id), 5) }, false)
  await assert.rejects(show.play(true), /先开播/)
  await show.start({ handoff: '玩游戏', confirm: true })
  await show.play(true)
  await until(() => b.said.length, '游戏那面开始想')
  assert.match(b.said[0], /"砍几棵树"/) // 先等她派第一件活
  await b.use('execute', { goal: { ability: 'maicraft:obtain' } })
  b.end()
  mod.finish(1)
  await until(() => b.said.at(-1).includes('做完了'), '做完叫醒')
  b.end('砍到木头了')
  await until(() => heard.some(x => x.includes('- 砍到木头了')), '讲给观众')
  const types = show.state().recent.map(r => r.type)
  assert.ok(types.includes('order') && types.includes('game'))
  mod.emit({ kind: 'player', sender: 'Alex', sender_online: true, text: '一起玩吗' }, 'chat')
  await until(() => heard.some(x => x.includes('【游戏公屏】\n- "Alex"')), '公屏也能聊')
  await show.stop()
  assert.equal(show.state().game.phase, 'off')
  assert.equal(mod.sessions.size, 0)
})
