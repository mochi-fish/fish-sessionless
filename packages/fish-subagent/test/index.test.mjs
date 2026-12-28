import assert from 'node:assert/strict'
import { test } from 'node:test'
import { NOTE, SYSTEM, apply } from '../index.mjs'

/** 只有用得到的那几样的假宿主 */
function host(config) {
  const on = {}
  let guard
  apply({ on(type, f) { (on[type] ??= []).push(f) }, tools: { guard(f) { guard = f } } }, { session: 's', ...config })
  let n = 0
  const agent = (id, header = {}) => {
    const a = { session: { id, header }, sections: [], root: undefined }
    a.all = ['read', 'bash', 'im_send', 'subagent'].map(name => ({ name }))
    const registrations = { get: n => a.all.find(t => t.name === n), getAll: () => a.all }
    a.ctx = { tools: { setRoot(r) { r.include(registrations); a.root = r } }, systemPrompt: { section(s) { a.sections.push(s) } } }
    return a
  }
  const main = agent('s')
  const emit = (type, data) => on['session/event'][0]({ id: 's' }, { type, seq: ++n, data })
  return {
    main, agent,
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
const settled = { content: text('Background subagent agent-1 finished'), source: { kind: 'subagent-settled' } }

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
  h.turn(settled)
  assert.equal(h.use('send_message'), undefined)
  h.turn(danmaku, settled)
  assert.match(h.use('send_message'), /没派出去/)
})

test('fork 不开，配置里打开才行', () => {
  const h = host()
  h.turn(owner)
  assert.match(h.use('subagent_fork'), /用 subagent/)
  const open = host({ fork: true })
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
})
