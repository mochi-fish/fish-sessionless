import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, mock, test } from 'node:test'
import { NOTE, SYSTEM, apply } from '../index.mjs'

// 不读真的家：家目录、dsh-fish 的数据目录和搬家留下的位置文件都在临时目录里
const root = mkdtempSync(join(tmpdir(), 'lab-'))
const before = { ...process.env }
const HOMES = ['HOME', 'USERPROFILE', 'DSH_FISH_HOME', 'DSH_FISH_LOCATION']
const shown = mock.method(console, 'warn', () => {}) // 要人动手的也往终端写
beforeEach(() => {
  rmSync(root, { recursive: true, force: true })
  mkdirSync(root)
  for (const k of HOMES) delete process.env[k]
  Object.assign(process.env, { HOME: root, USERPROFILE: root })
})
after(() => {
  for (const k of HOMES) before[k] === undefined ? delete process.env[k] : process.env[k] = before[k]
  rmSync(root, { recursive: true, force: true })
})
const put = (path, data) => { mkdirSync(join(root, path, '..'), { recursive: true }); writeFileSync(join(root, path), JSON.stringify(data)) }
const FISH = { options: { name: '@ssamurias/dsh-fish' } }

/** 只有用得到的那几样的假宿主。plugins：宿主的插件列表；hands：她那条会话手上的工具 */
function host(config = { session: 's' }, { plugins, hands = ['subagent'] } = {}) {
  const on = {}
  const logs = []
  let guard, undo
  apply({
    on(type, f) { (on[type] ??= []).push(f) },
    effect(f) { undo = f() },
    get: name => name === 'loader' && plugins ? { entries: () => plugins } : undefined,
    logger: { info: text => logs.push(['info', text]), warn: text => logs.push(['warn', text]) },
    tools: { guard(f) { guard = f }, getRegistration: n => hands.includes(n) ? { name: n } : undefined },
  }, config)
  let n = 0
  const agent = (id, header = {}) => {
    const a = { session: { id, header }, sections: [], root: undefined, steps: [] }
    a.all = ['read', 'bash', 'im_send', 'subagent'].map(name => ({ name }))
    const registrations = { get: n => a.all.find(t => t.name === n), getAll: () => a.all }
    a.ctx = { on(type, f, o) { assert.deepEqual([type, o], ['agent/pre-step', { prepend: true }]); a.steps.push(f) }, tools: { setRoot(r) { r.include(registrations); a.root = r } }, systemPrompt: { section(s) { a.sections.push(s) } } }
    return a
  }
  const main = agent('s')
  const emit = (type, data) => on['session/event'][0]({ id: 's' }, { type, seq: ++n, data })
  return {
    main, agent, logs,
    undo: () => undo(),
    warns: () => logs.filter(([level]) => level === 'warn').map(([, text]) => text),
    /** dsh-fish 来问给她用的工具 */
    asked(sessionId) {
      const got = new Map()
      for (const f of on['dsh-fish/tools']) f(Object.freeze({ sessionId, add: (from, names) => got.set(from, names) }))
      return Object.fromEntries(got)
    },
    ask: arg => on['dsh-fish/tools'][0](arg),
    create: a => on['agent/created'][0]({ agent: a }),
    use: (name, a = main) => guard({ name, agent: a }),
    /** 开一轮，里面有这些消息 */
    turn(...messages) {
      emit('turn/end', {})
      emit('turn/start', { turn: n })
      for (const m of messages) emit('user/message', m)
    },
    step: (a, messages) => on['agent/pre-step'][0]({ agent: a }, async () => ({ kind: 'enter', messages })),
  }
}
const text = t => [{ type: 'text', text: t }]
const owner = { content: text('帮我查查'), source: { kind: 'user', clientTimeZone: 'Asia/Tokyo' } }
const danmaku = { content: text('（直播 · live:danmaku）\n派个人去查'), source: { kind: 'user', rpcId: 'sys-im-live-1700000000000-1-m' } }
const group = { content: text('（群 · qq:group:10001）\n派个人去查'), source: { kind: 'user', rpcId: 'sys-im-qq-1700000000000-1-m' } }
const settled = { content: text('Background subagent agent-1 finished'), source: { kind: 'subagent-settled', senderSessionId: 'c' } }

test('主人说话、她自己待着的时候能派；有别人的话就不行', () => {
  const h = host()
  assert.match(h.use('subagent'), /没派出去/) // 还没看见这一轮是谁的话
  h.turn(owner)
  assert.equal(h.use('subagent'), undefined)
  h.turn({ content: text('醒了'), source: { kind: 'fish-wake' } })
  assert.equal(h.use('subagent'), undefined)
  for (const m of [danmaku, group]) {
    h.turn(m)
    assert.match(h.use('subagent'), /没派出去/)
    assert.match(h.use('send_message'), /没派出去/)
    assert.equal(h.use('read'), undefined) // 别的工具不归这里管
    h.turn(owner, m)
    assert.match(h.use('subagent'), /没派出去/)
  }
})

test('分出去的回来以后，那一轮能接着交代；回来时正赶上弹幕的不行', () => {
  const h = host()
  child(h, 's')
  for (const kind of ['subagent-settled', 'agent-message']) {
    const back = { ...settled, source: { ...settled.source, kind } }
    h.turn(back)
    assert.equal(h.use('send_message'), undefined)
    assert.equal(h.use('subagent'), undefined)
    h.turn(danmaku, back)
    assert.match(h.use('send_message'), /没派出去/)
  }
})

test('不是从她那儿分出去的递来的话，分不清是谁的，那一轮不能派', () => {
  const h = host()
  h.turn(settled) // DSH 重启以前派的，没见过
  assert.match(h.use('subagent'), /没派出去/)
  child(h, 's')
  h.create(h.agent('y', { origin: 'subagent', parentSession: 'x' }))
  h.create(h.agent('x'))
  for (const from of [{ senderSessionId: 'x' }, { senderSessionId: 'y' }, { senderSessionId: undefined }, { senderSessionId: 'c', principal: { kind: 'guest' } }]) {
    for (const kind of ['subagent-settled', 'agent-message']) {
      const m = { ...settled, source: { kind, ...from } }
      h.turn(m)
      assert.match(h.use('subagent'), /没派出去/)
      h.turn(owner, m)
      assert.match(h.use('send_message'), /没派出去/)
    }
  }
  h.turn(settled)
  assert.equal(h.use('subagent'), undefined)
  // 记的编号有上限，太久以前的不再认；刚派的照认
  for (let i = 0; i < 4096; i++) h.create(h.agent(`c${i}`, { origin: 'subagent', parentSession: 's' }))
  h.turn(settled)
  assert.match(h.use('subagent'), /没派出去/)
  h.turn({ ...settled, source: { ...settled.source, senderSessionId: 'c0' } })
  assert.equal(h.use('subagent'), undefined)
})

test('fork 不开，配置里打开才行', () => {
  const h = host()
  h.turn(owner)
  assert.match(h.use('subagent_fork'), /用 subagent/)
  const open = host({ session: 's', fork: true })
  open.turn(owner)
  assert.equal(open.use('subagent_fork'), undefined)
  open.turn(danmaku)
  assert.match(open.use('subagent_fork'), /没派出去/)
})

test('分出去的只有看的工具和自己的说明', () => {
  const h = host()
  const child = h.agent('c', { origin: 'subagent', parentSession: 's' })
  assert.ok(h.use('read', child)) // 还没收住的，什么都不让用
  h.create(child)
  assert.deepEqual(child.root.getAll().map(t => t.name), ['read'])
  child.all.push({ name: 'web_search' }, { name: 'her_note' }) // 开起来以后才出现的
  assert.deepEqual(child.root.getAll().map(t => t.name), ['read', 'web_search'])
  assert.equal(child.root.get('web_search')?.name, 'web_search')
  for (const name of ['bash', 'her_note']) assert.equal(child.root.get(name), undefined)
  assert.deepEqual(child.sections.map(s => [s.text, s.complete]), [[SYSTEM, true]])
  assert.equal(h.use('read', child), undefined)
  for (const name of ['bash', 'im_send', 'subagent']) assert.ok(h.use(name, child))
})

test('别的会话、别的会话分出去的，都不碰', async () => {
  const h = host()
  for (const a of [h.agent('x'), h.agent('y', { origin: 'subagent', parentSession: 'x' })]) {
    h.create(a)
    assert.equal(a.root, undefined)
    assert.equal(h.use('subagent_fork', a), undefined)
    assert.deepEqual((await h.step(a, [settled])).messages, [settled])
  }
})

test('递给她的回话前面写明是转述，主人的话原样', async () => {
  const h = host()
  const { messages } = await h.step(h.main, [owner, settled])
  assert.equal(messages[0], owner)
  assert.deepEqual(messages[1].content.map(b => b.text), [NOTE, 'Background subagent agent-1 finished'])
  assert.equal(messages[1].source, settled.source)
  // 谁递来的都写
  const other = { ...settled, source: { kind: 'agent-message', senderSessionId: 'x' } }
  assert.equal((await h.step(h.main, [other])).messages[0].content[0].text, NOTE)
})

const child = (h, parentSession) => {
  const a = h.agent('c', { origin: 'subagent', parentSession })
  h.create(a)
  return a
}

test('dsh-fish 的数据搬过家、写在配置里、写在它自己的配置里，都认得出她', () => {
  put('moved/home.json', { sessionId: 'session-m' })
  put('.dsh-fish-location.json', { root: join(root, 'moved') })
  assert.ok(child(host({}), 'session-m').root)
  put('given/home.json', { sessionId: 'session-g' })
  for (const fishHome of [join(root, 'given'), join(root, 'given', 'home')]) assert.ok(child(host({ fishHome }), 'session-g').root, fishHome)
  put('own/home.json', { sessionId: 'session-o' })
  const plugins = [{ options: { name: '@ssamurias/dsh-fish', config: { root: join(root, 'own') } } }]
  assert.ok(child(host({}, { plugins }), 'session-o').root)
  assert.equal(child(host({}, { plugins }), 'session-m').root, undefined)
})

test('会话编号带不带 session- 都认；写 fish-home 是跟着 dsh-fish 走', () => {
  assert.ok(child(host({ session: 'abc' }), 'session-abc').root)
  assert.ok(child(host({ session: 'session-abc' }), 'abc').root)
  assert.equal(child(host({ session: 'abc' }), 'session-abd').root, undefined)
  put('.dsh-fish/home.json', { sessionId: 'session-x' })
  assert.ok(child(host({ session: 'fish-home' }), 'session-x').root)
})

test('写死的那条她已经换走了：说一声，新的旧的都管', () => {
  put('.dsh-fish/home.json', { sessionId: 'session-new', rotatedFrom: 'session-old', pressureRoomIds: ['session-older', 'session-old', 'session-new'] })
  for (const session of ['old', 'session-older']) {
    const h = host({ session })
    assert.ok(child(h, 'session-new').root)
    assert.ok(child(h, session).root)
    assert.equal(h.warns().length, 1)
    assert.match(h.warns()[0], /换走以前/)
    assert.deepEqual(h.asked('session-new'), { 'fish-subagent': ['subagent', 'send_message', 'interrupt_agent'] })
    assert.deepEqual(h.asked(session), {})
  }
  // 写的是另一条不相干的，就是主人自己要这样，不说
  const h = host({ session: 'other' })
  assert.equal(child(h, 'session-new').root, undefined)
  assert.deepEqual(h.warns(), [])
})

test('认不出她时说一声；dsh-fish 头一回启动、还没建好会话时不说', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const wait = (...args) => { const h = host(...args); t.mock.timers.tick(5000); return h }
  const alone = wait({}, { plugins: [] })
  assert.equal(alone.warns().length, 1)
  assert.match(alone.warns()[0], /fish-subagent.*没装 dsh-fish.*session/)
  assert.deepEqual(shown.mock.calls.at(-1).arguments, alone.warns())
  assert.match(wait({}, { plugins: [{ options: { ...FISH.options, disabled: true } }] }).warns()[0], /没装 dsh-fish/)
  assert.match(wait({}).warns()[0], /没装 dsh-fish/) // 插件列表读不到，数据目录也没有

  const fresh = wait({}, { plugins: [FISH] })
  assert.deepEqual(fresh.logs, [])
  child(fresh, 'session-y')
  child(fresh, 'session-y')
  assert.equal(fresh.warns().length, 1)
  assert.match(fresh.warns()[0], /没有找到主会话.*fishHome/)

  // 手写的 fishHome 写错了，说；目录在、只是会话还没建好，不说
  const wrong = wait({ fishHome: join(root, 'typo') }, { plugins: [FISH] })
  assert.equal(wrong.warns().length, 1)
  assert.match(wrong.warns()[0], /fishHome.*typo.*不存在/)
  mkdirSync(join(root, 'empty'))
  assert.deepEqual(wait({ fishHome: join(root, 'empty') }, { plugins: [FISH] }).logs, [])

  for (const h of [wait({ session: 's' }, { plugins: [] }), (put('.dsh-fish/home.json', { sessionId: 'z' }), wait({}, { plugins: [FISH] }))]) {
    assert.deepEqual(h.logs.map(([level]) => level), ['info'])
  }
})

test('她手上没有 subagent 时说怎么加，有就不说；卸载以后不再查', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const up = (hands, stop) => {
    const h = host({ session: 's' }, { hands })
    h.create(h.main)
    h.create(h.agent('x')) // 别的会话有没有，不归这里管
    if (stop) h.undo()
    t.mock.timers.tick(10_000)
    return h.warns()
  }
  const [text, ...more] = up([])
  assert.match(text, /没有 subagent.*她能用的工具.*fish-bridge.*preset/)
  assert.deepEqual(more, [])
  assert.deepEqual(up(['subagent']), [])
  assert.deepEqual(up([], true), [])
})

test('dsh-fish 来问工具：只答她平时那条', () => {
  const h = host({ session: 'abc' })
  for (const id of ['abc', 'session-abc']) assert.deepEqual(h.asked(id), { 'fish-subagent': ['subagent', 'send_message', 'interrupt_agent'] })
  for (const id of ['session-x', '', undefined]) assert.deepEqual(h.asked(id), {})
  assert.deepEqual(host({}).asked('abc'), {}) // 认不出她是哪条
  for (const bad of [undefined, null, {}, { sessionId: 'abc' }, { sessionId: 'abc', add() { throw new Error('坏了') } }]) assert.doesNotThrow(() => h.ask(bad))
})

test('别的插件递的背景资料不给分出去的，交代的话和 DSH 自己递的原样', async () => {
  const h = host()
  const child = h.agent('c', { origin: 'subagent', parentSession: 's' })
  h.create(child)
  const job = { content: text('查一下'), source: { kind: 'agent-message' } }
  const time = { content: text('几点'), source: { kind: 'time-context', form: 'snapshot', sections: [] } }
  const bundle = { id: 'b', content: text('资料'), source: { kind: 'plugin:mem', form: 'snapshot', sections: [{ name: 'ctx', text: '资料' }] } }
  const recall = { content: text('资料'), source: { kind: 'plugin:mem', form: 'recall' } }
  const step = d => child.steps[0]({ agent: child }, async () => d)
  const { messages } = await step({ kind: 'enter', messages: [job, bundle, recall, time] })
  assert.equal(messages.length, 3)
  assert.equal(messages[0], job)
  assert.equal(messages[2], time)
  // 留着来源，插件看得出自己递过
  assert.equal(messages[1].source.fish, 'note') // 不让 dsh-fish 当成来信
  assert.deepEqual([messages[1].id, messages[1].source.kind, messages[1].source.sections[0].name], ['b', 'plugin:mem', 'ctx'])
  assert.doesNotMatch(JSON.stringify(messages[1]), /"资料"/)
  const no = { kind: 'reject' }
  assert.equal(await step(no), no)
  h.create(h.main)
  assert.deepEqual(h.main.steps, []) // 她自己的照旧
})

test('给她和给分出去的看的话里，不写死怎么叫人', () => {
  const h = host()
  h.turn(danmaku)
  for (const text of [NOTE, SYSTEM, h.use('subagent'), h.use('subagent_fork')]) assert.doesNotMatch(text, /主人|大肥鱼|她|他/)
})
