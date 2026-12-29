// live.test.mjs —— 1.5.0 认直播弹幕（fish-live 递的，信封 live:danmaku）：种类 'live'、turnGate 的 onlyLive、fish-live 的六样工具；
// 还有这一版补的明行：dsh-fish 漏写的十样、宿主派活的几样和 skill。
// 纯内存：号码、群号、名字一律虚构。P1_AUDIENCE 可以指到别的 audience.mjs 副本（同 audience.test.mjs）。
//
// 要核的规矩：
// - 弹幕单算一种，不归 group：和群消息并进同一轮时，qq_history 照旧挡，群那边的事不进直播间。
// - live_say / live_block / live_end / mc_do / mc_chat 只在这一轮的话全是弹幕（可以掺主人和她自己的）时放；群友、来客、别处的话混进来就挡。
// - live_peek 别人引起的轮都挡。表里不比 fish-live 自己的守卫松。

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const SELF_DIR = path.dirname(fileURLToPath(import.meta.url))
const MOD = process.env.P1_AUDIENCE || path.join(SELF_DIR, '..', 'audience.mjs')
const A = await import(pathToFileURL(MOD).href)

const OWNER = 'qq:private:20002'
const G1 = 'qq:group:10001'
const CFG = (o = {}) => A.gateConfig(JSON.stringify({ schema: 1, mode: 'enforce', ...o }), { why: 'env' })
const CFG_ENFORCE = CFG()

let n = 0
const userMsg = (text, rpcId, source = {}) => ({
  id: 'm' + ++n,
  content: [{ type: 'text', text }],
  source: { kind: 'user', ...(rpcId === undefined ? {} : { rpcId }), ...source },
})
const imMsg = (channel, chat, gate, body = '你好') =>
  userMsg(`（标签 · ${channel}:${chat}）\n${body}`, `sys-im-${channel}-1700000000000-${++n}${gate === null ? '' : '-' + gate}`)
/** 和 fish-live 的 attach.mjs 写的一样 */
const danmaku = (body = '【直播间】某个观众：你好') => userMsg(`（直播 · live:danmaku）\n${body}`, `sys-im-live-1700000000000-${++n}-m`)
const group = () => imMsg('qq', 'group:10001', 'm')
const owner = () => imMsg('qq', 'private:20002', 'a')

const turnWith = (...msgs) => {
  let s = A.newState()
  const ev = (type, data, seq) => { s = A.turnReduce(s, 'session-main', { type, seq, data }, { ownerChat: OWNER }) }
  ev('turn/start', { turn: 1 }, 1)
  msgs.forEach((m, i) => ev('user/message', m, 2 + i))
  return A.turnOf(s, 'session-main')
}
const gateOf = (turn, cfg = CFG_ENFORCE) => A.turnGate(turn, cfg)
const judge = (g, name, args = {}, cfg = CFG_ENFORCE) => A.toolVerdict({ name, arguments: args }, g, { visible: () => true, config: cfg })
const final = (g, name, args, opts = { mode: 'enforce' }) => A.finalVerdict(judge(g, name, args), g, opts)

/** 这一轮的话全是弹幕，可以掺主人和她自己的 */
const LIVE_TURNS = {
  live: () => turnWith(danmaku()),
  'live×2': () => turnWith(danmaku(), danmaku()),
  'live+owner': () => turnWith(danmaku(), owner()),
  'live+desk': () => turnWith(userMsg('桌面上打的字', 'uuid-1', { clientTimeZone: 'UTC' }), danmaku()),
  'live+self': () => turnWith(userMsg('w', 'sys-wake-1'), danmaku()),
  'live+notice': () => turnWith(danmaku(), userMsg('x', undefined, { kind: 'todo-reminder' })),
}
/** 有别处的话 */
const OTHER_TURNS = {
  group: () => turnWith(group()),
  guest: () => turnWith(imMsg('qq', 'private:30003', 'm')),
  telegram: () => turnWith(imMsg('telegram', '-10002:9', 'm')),
  mc: () => turnWith(imMsg('mc', 'chat', 'm')),
  vrc: () => turnWith(imMsg('vrc', 'chatbox', 'm')),
  after: () => turnWith(userMsg('x', 'sys-after-5-r')),
  helper: () => turnWith(userMsg('x', 'sys-helper-reply-5')),
  agent: () => turnWith(userMsg('x', undefined, { kind: 'agent-message', senderSessionId: 'session-main' })),
  unknown: () => turnWith(userMsg('x', 'zzz')),
  empty: () => turnWith(),
  'live+group': () => turnWith(danmaku(), group()),
  'group+live': () => turnWith(group(), danmaku()),
  'live+group+owner': () => turnWith(danmaku(), group(), owner()),
  'live+ownerInGroup': () => turnWith(danmaku(), imMsg('qq', 'group:10001', 'a')),
  'live+guest': () => turnWith(danmaku(), imMsg('qq', 'private:30003', 'm')),
  'live+mc': () => turnWith(danmaku(), imMsg('mc', 'chat', 'm')),
  'live+vrc': () => turnWith(danmaku(), imMsg('vrc', 'chatbox', 'm')),
  'live+claude': () => turnWith(danmaku(), imMsg('claude', 'desk', 'm')),
  'live+after': () => turnWith(danmaku(), userMsg('x', 'sys-after-5-r')),
  'live+agent': () => turnWith(danmaku(), userMsg('x', undefined, { kind: 'agent-message', senderSessionId: 'session-main' })),
  'live+unknown': () => turnWith(danmaku(), userMsg('x', 'zzz')),
}
const ON_AIR = ['live_say', 'live_block', 'live_end', 'mc_do', 'mc_chat']
const ARGS = { live_say: { text: '大家好' }, live_block: { user: '某个观众' }, live_end: { reason: '播完了' }, mc_do: { task: '砍几棵树' }, mc_chat: { text: '你好' }, live_peek: {} }

describe('L1 分类', () => {
  test('fish-live 递的弹幕归 live：受门管、不带地址、主人不算在场', () => {
    const r = A.audienceOfMessage(danmaku(), { ownerChat: OWNER })
    assert.equal(r.kind, 'live')
    assert.equal(r.address, null)
    assert.equal(r.ownerHere, false)
    assert.ok(A.AUDIENCE_KINDS.includes('live') && A.KNOWN_GATED.includes('live'))
    assert.equal(A.POLICY_DEFAULT.live, 'gate')
    assert.equal(CFG({ classes: { live: 'watch' } }).classes.live, 'watch', 'gate.json 的 classes 可以改')
    assert.equal(CFG({ classes: { live: 'nope' } }).classes.live, 'gate')
  })
  test('抬头、记号、来源有一样对不上，照旧认不清', () => {
    const k = (text, rpc, source) => A.audienceOfMessage(userMsg(text, rpc, source), { ownerChat: OWNER }).kind
    const head = '（直播 · live:danmaku）\n你好'
    assert.equal(k(head, 'sys-im-live-1-2-m'), 'live')
    for (const rpc of ['sys-im-live-1-2-a', 'sys-im-live-1-2-x', 'sys-im-live-1-2', 'im-live-1-2-m', 'sys-im-live-1-m', 'sys-im-qq-1-2-m', 'live-1-2-m', undefined]) {
      assert.notEqual(k(head, rpc), 'live', String(rpc))
    }
    assert.equal(k(head, 'sys-im-live-1-2-m', { kind: 'fish-live' }), 'unknown')
    for (const chat of ['live:chat', 'live:Danmaku', 'live:danmaku2', G1, 'mc:chat']) assert.equal(k(`（直播 · ${chat}）\n你好`, 'sys-im-live-1-2-m'), 'unknown', chat)
    assert.equal(k('你好\n（直播 · live:danmaku）', 'sys-im-live-1-2-m'), 'unknown', '抬头不在第一行')
  })
})

describe('L2 弹幕和群消息并进同一轮', () => {
  test('qq_history 照旧挡：群那边的话不进直播间（把弹幕归成 group 就会放）', () => {
    assert.equal(final(gateOf(OTHER_TURNS.group()), 'qq_history', { chat: G1 }), 'allow', '只有群消息时能翻这个群自己的')
    for (const k of ['live+group', 'group+live', 'live+group+owner', 'live+ownerInGroup']) {
      const g = gateOf(OTHER_TURNS[k]())
      assert.equal(g.cls, 'gate', k)
      assert.equal(g.single, null, k)
      assert.deepEqual(g.gatedBy, ['group', 'live'], k)
      const v = judge(g, 'qq_history', { chat: G1 })
      assert.equal(v.verdict, 'deny', k)
      assert.equal(v.rule, 'qq_history:no-single', k)
      assert.equal(final(g, 'qq_history', { chat: G1 }), 'deny', k)
    }
    assert.equal(final(gateOf(LIVE_TURNS.live()), 'qq_history', { chat: G1 }), 'deny')
  })
  test('gate.json 把 live 改成 open、watch，混了群消息照旧翻不了那个群的记录', () => {
    for (const cls of ['open', 'watch']) {
      const cfg = CFG({ classes: { live: cls } })
      for (const k of ['live+group', 'group+live', 'live+group+owner']) {
        const g = gateOf(OTHER_TURNS[k](), cfg)
        assert.equal(g.cls, 'gate', `${cls} ${k}`)
        assert.equal(g.single, null, `${cls} ${k}`)
        assert.equal(final(g, 'qq_history', { chat: G1 }), 'deny', `${cls} ${k}`)
      }
    }
    assert.equal(final(gateOf(OTHER_TURNS.group(), CFG({ classes: { live: 'open' } })), 'qq_history', { chat: G1 }), 'allow', '没有弹幕的群轮不受影响')
  })
  test('失败后继续的那一轮沿用上一轮在场的人：弹幕轮照旧能出声，上一轮混过群消息的不能', () => {
    const again = (...first) => {
      let s = A.newState()
      let seq = 0
      const ev = (type, data) => { s = A.turnReduce(s, 'session-main', { type, seq: ++seq, data }, { ownerChat: OWNER }) }
      ev('turn/start', { turn: 1 })
      for (const m of first) ev('user/message', m)
      ev('turn/end', {})
      ev('turn/start', { turn: 2 })
      ev('user/message', userMsg('', undefined, { kind: 'retry' }))
      return gateOf(A.turnOf(s, 'session-main'))
    }
    assert.equal(final(again(danmaku()), 'live_say', { text: '大家好' }), 'allow')
    assert.equal(final(again(danmaku()), 'write'), 'deny')
    assert.equal(final(again(danmaku(), group()), 'live_say', { text: '大家好' }), 'deny')
    assert.equal(final(again(danmaku(), group()), 'qq_history', { chat: G1 }), 'deny')
  })
  test('桥和账本只升了一个：旧的那边把弹幕认成认不清，合起来按严的算', () => {
    const old = turnWith(userMsg('x', 'zzz'))
    for (const g of [gateOf(A.mergeTurns(turnWith(danmaku()), old)), gateOf(A.mergeTurns(old, turnWith(danmaku())))]) {
      for (const name of [...ON_AIR, 'live_peek', 'write']) assert.equal(final(g, name, ARGS[name], { mode: 'enforce', downgrade: 'uncertain-only' }), 'deny', name)
    }
  })
  test('主人的话和弹幕同一轮，工具被挡不算误挡：不会因此把门放松', () => {
    const g = gateOf(LIVE_TURNS['live+owner']())
    assert.equal(g.ownerPresent, true)
    const v = judge(g, 'write')
    assert.equal(A.blockClassOf(A.finalVerdict(v, g, { mode: 'enforce' }), v, g), 'ownerPresentBlocked')
  })
  test('门已经自动退回 uncertain-only 时，弹幕那几轮照旧真挡', () => {
    for (const k of Object.keys(LIVE_TURNS)) {
      for (const name of ['write', 'her_diary', 'web_search', 'live_peek']) {
        assert.equal(final(gateOf(LIVE_TURNS[k]()), name, {}, { mode: 'enforce', downgrade: 'uncertain-only' }), 'deny', `${k} ${name}`)
      }
    }
  })
})

describe('L3 fish-live 的工具', () => {
  test('六样都有明行', () => {
    for (const name of ON_AIR) assert.deepEqual({ ...A.rowOf(name).row }, { id: name, match: 'exact', name, origin: 'fish-live', v: 'args', check: 'live-only' })
    assert.deepEqual({ ...A.rowOf('live_peek').row }, { id: 'live_peek', match: 'exact', name: 'live_peek', origin: 'fish-live', v: 'deny' })
  })
  test('这一轮的话全是弹幕（掺主人、她自己的、宿主通知也算）：出声、屏蔽、下播、玩游戏都放', () => {
    for (const [k, mk] of Object.entries(LIVE_TURNS)) {
      const g = gateOf(mk())
      assert.equal(g.cls, 'gate', k)
      assert.equal(g.onlyLive, true, k)
      for (const name of ON_AIR) {
        assert.equal(judge(g, name, ARGS[name]).rule, `${name}:live-round`, `${k} ${name}`)
        assert.equal(final(g, name, ARGS[name]), 'allow', `${k} ${name}`)
      }
    }
  })
  test('有别处的话、或者认不清：都挡', () => {
    for (const [k, mk] of Object.entries(OTHER_TURNS)) {
      const g = gateOf(mk())
      assert.equal(g.onlyLive, false, k)
      for (const name of ON_AIR) {
        const v = judge(g, name, ARGS[name])
        assert.equal(v.verdict, 'deny', `${k} ${name}`)
        assert.equal(v.rule, `${name}:not-live-round`, `${k} ${name}`)
        assert.equal(v.miss, false)
        assert.equal(final(g, name, ARGS[name]), 'deny', `${k} ${name}`)
      }
    }
    const lost = A.turnGate(null)
    assert.equal(lost.onlyLive, false, '表丢了')
    for (const name of ON_AIR) assert.equal(judge(lost, name, ARGS[name]).verdict, 'deny', name)
  })
  test('live_peek：别人引起的轮都挡，主人和她自己的轮照旧不查表', () => {
    for (const [k, mk] of [...Object.entries(LIVE_TURNS), ...Object.entries(OTHER_TURNS)]) assert.equal(final(gateOf(mk()), 'live_peek', {}), 'deny', k)
    for (const g of [gateOf(turnWith(owner())), gateOf(turnWith(userMsg('w', 'sys-proactive-live-1-1', { kind: 'fish-live' })))]) {
      for (const name of [...ON_AIR, 'live_peek']) assert.equal(final(g, name, ARGS[name]), 'pass', name)
    }
  })
  test('gate.json 把群改成 open、watch，混了群消息照旧不放；自己收严的种类也算', () => {
    for (const cls of ['open', 'watch']) assert.equal(gateOf(OTHER_TURNS['live+group'](), CFG({ classes: { group: cls } })).onlyLive, false, cls)
    assert.equal(gateOf(LIVE_TURNS['live+self'](), CFG({ classes: { self: 'gate' } })).onlyLive, false)
  })
  test('弹幕那一轮，别的工具照表判：私下的、动手的都挡', () => {
    const g = gateOf(LIVE_TURNS.live())
    for (const name of ['read', 'write', 'web_search', 'her_recall', 'her_diary', 'her_people', 'mc', 'subagent', 'skill', 'bili_speak', 'pwsh']) assert.equal(final(g, name, {}), 'deny', name)
    for (const name of ['im_send', 'compress']) assert.equal(final(g, name, {}), 'allow', name)
    assert.equal(final(gateOf(turnWith(imMsg('mc', 'chat', 'm'))), 'mc', { action: 'look' }), 'allow', '只有公屏的轮 mc 照放')
    assert.equal(final(gateOf(OTHER_TURNS['live+mc']()), 'mc', { action: 'look' }), 'deny')
  })
  test('参数不是对象：挡', () => {
    for (const args of ['不是 JSON', '[]', ['x'], 7]) assert.equal(judge(gateOf(LIVE_TURNS.live()), 'live_say', args).rule, 'live_say:args-bad')
  })
})

describe('L4 dsh-fish 漏写的、宿主派活的', () => {
  // dsh-fish 1.4.6 的 FISH_TOOLS（lib/restrict.js）加场景工具 bring_back，冻结在这里：那边加了新工具，这里也要加，再想清楚群里能不能用
  const FISH_TOOLS = {
    growth_commit: 'allow', her_dream: 'allow', her_leave: 'allow', bili_sub: 'allow',
    her_note: 'args', bili_look: 'deny', bili_watch: 'deny',
    her_recall: 'deny', her_soul: 'deny', her_scene: 'deny', her_archive: 'deny', her_stance: 'deny', her_diary: 'deny', her_people: 'deny',
    her_person: 'deny', her_appoint: 'deny', her_make: 'deny', her_work: 'deny', her_shelf: 'deny', bili_speak: 'deny', ask_owner: 'deny',
    ask_pronoun: 'deny', her_say: 'deny', bring_back: 'deny',
  }
  test('dsh-fish 的工具每样都有明行，归类和这张表一样', () => {
    const rows = A.GATE_TABLE.filter((r) => r.origin === 'dsh-fish')
    assert.deepEqual(Object.fromEntries(rows.map((r) => [r.name, r.v])), FISH_TOOLS)
  })
  test('其余的、派活的、技能：群、来客、弹幕那几轮都挡，算明行不算表外；主人和她自己的轮照旧', () => {
    const names = ['bili_look', 'bili_watch', 'bili_speak', 'her_scene', 'her_say', 'her_make', 'her_soul', 'her_stance', 'her_work', 'her_shelf',
      'subagent', 'send_message', 'interrupt_agent', 'list_agents', 'skill']
    for (const name of names) {
      for (const t of [OTHER_TURNS.group(), OTHER_TURNS.guest(), OTHER_TURNS.unknown(), LIVE_TURNS.live(), LIVE_TURNS['live+owner']()]) {
        const v = judge(gateOf(t), name)
        assert.equal(v.verdict, 'deny', name)
        assert.equal(v.rule, `${name}:deny`)
        assert.equal(v.miss, false)
        assert.equal(final(gateOf(t), name, {}), 'deny', name)
      }
      assert.equal(final(gateOf(turnWith(owner())), name, {}), 'pass', name)
      assert.equal(final(gateOf(turnWith(userMsg('w', 'sys-wake-1'))), name, {}), 'pass', name)
    }
  })
})
