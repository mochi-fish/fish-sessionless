// vrc.test.mjs —— 1.4.4 认 VRChat（桥第 33 条，可选模块）：种类 'vrc'、工具表的 vrc 一行、turnGate 的 onlyVrc。
// 纯内存：号码、群号、名字一律虚构；不写文件，不读家目录。环境变量 P1_AUDIENCE 可以指到别的 audience.mjs 副本（同 audience.test.mjs）。
//
// 要核的规矩：
// - 信封是 vrc:chatbox 的归 'vrc'（受门管，缺省 gate）；vrc 的别的聊天、信封和 id 对不上，照旧是 unknown。
// - vrc 的 free / stop / leave（交还身体、停下动作）哪一轮都放；join / do / look 只在这一轮受门管的种类全是 vrc、而且没有认不清的时候放。
// - 别的 action、action 不是字符串、参数不是对象：拒。别的键不看（多写一个键不能挡住交还）。
// - 主人的轮、open 的轮照旧不查这张表（pass）；她看不到 vrc 时照旧 pass（invisible）；用户手加的 blockTools / allowTools 照旧在表前面。

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const SELF_DIR = path.dirname(fileURLToPath(import.meta.url))
const MOD = process.env.P1_AUDIENCE || path.join(SELF_DIR, '..', 'audience.mjs')
const A = await import(pathToFileURL(MOD).href)

const OWNER = 'qq:private:20002'
const CFG = (o = {}) => A.gateConfig(JSON.stringify({ schema: 1, mode: 'enforce', ...o }), { why: 'env' })
const CFG_ENFORCE = CFG()

let n = 0
const userMsg = (text, rpcId, source = {}) => ({
  id: 'm' + ++n,
  content: [{ type: 'text', text }],
  source: { kind: 'user', ...(rpcId === undefined ? {} : { rpcId }), ...source },
})
const imMsg = (channel, chat, gate, body = '你好', label = '标签', sys = true) =>
  userMsg(`（${label} · ${channel}:${chat}）\n${body}`, `${sys ? 'sys-' : ''}im-${channel}-1700000000000-${++n}${gate === null ? '' : '-' + gate}`)
const vrcMsg = (gate = 'm', body = '「某个名字」进了房间') => imMsg('vrc', 'chatbox', gate, body)
const imgBlock = (name) => ({ type: 'image', attachment: { attachmentId: 'att-' + ++n, mediaType: 'image/jpeg', bytes: 1, width: 1, height: 1, name } })

class Sim {
  constructor(ctx = { ownerChat: OWNER }, sid = 'session-main') {
    this.s = A.newState()
    this.ctx = ctx
    this.sid = sid
    this.seq = 0
  }
  ev(type, data) {
    this.s = A.turnReduce(this.s, this.sid, { type, seq: ++this.seq, time: 1_800_000_000_000 + this.seq, data }, this.ctx)
    return this
  }
  start(turn = 1) { return this.ev('turn/start', { turn }) }
  user(m) { return this.ev('user/message', m) }
  gate(policy = CFG_ENFORCE) { return A.turnGate(A.turnOf(this.s, this.sid), policy) }
}
const turnWith = (...msgs) => { const s = new Sim().start(); for (const m of msgs) s.user(m); return s }

// 各种轮（每次现造，消息 id 不重复）
const TURNS = {
  owner: () => turnWith(imMsg('qq', 'private:20002', 'a')),
  desk: () => turnWith(userMsg('桌面上打的字', undefined, { clientTimeZone: 'Asia/Tokyo' })),
  self: () => turnWith(userMsg('w', 'sys-wake-1')),
  group: () => turnWith(imMsg('qq', 'group:10001', 'm')),
  guest: () => turnWith(imMsg('qq', 'private:30003', 'm')),
  unknown: () => turnWith(userMsg('x', 'zzz')),
  claude: () => turnWith(imMsg('claude', 'desk', 'm')),
  mc: () => turnWith(imMsg('mc', 'chat', 'm')),
  vrc: () => turnWith(vrcMsg()),
  'vrc+owner': () => turnWith(vrcMsg(), imMsg('qq', 'private:20002', 'a')),
  'vrc+self': () => turnWith(userMsg('w', 'sys-wake-2'), vrcMsg()),
  'vrc+claude': () => turnWith(vrcMsg(), imMsg('claude', 'desk', 'm')),
  'vrc+group': () => turnWith(vrcMsg(), imMsg('qq', 'group:10001', 'm')),
  'vrc+guest': () => turnWith(imMsg('qq', 'private:30003', 'm'), vrcMsg()),
  'vrc+mc': () => turnWith(vrcMsg(), imMsg('mc', 'chat', 'm')),
  'vrc+unknown': () => turnWith(vrcMsg(), userMsg('x', 'zzz')),
  'vrc+after': () => turnWith(vrcMsg(), userMsg('a', 'sys-after-5-r')),
  empty: () => new Sim().start(),
}
const RELEASE = ['free', 'stop', 'leave']
const BORROW = ['join', 'do', 'look']
const vctx = { visible: () => true }
const vrcCall = (args) => ({ name: 'vrc', arguments: args })

describe('V1 分类', () => {
  test('vrc:chatbox 归 vrc：三种记号、没记号、老 id 都一样；图名照收', () => {
    for (const gate of ['m', 'a', 'x', null]) {
      const r = A.audienceOfMessage(vrcMsg(gate), { ownerChat: OWNER })
      assert.equal(r.kind, 'vrc', String(gate))
      assert.equal(r.gate, gate)
      assert.equal(r.address, null)
      assert.equal(r.ownerHere, false, '-a 也不算主人在场（和 mc 一样）')
    }
    assert.equal(A.audienceOfMessage(imMsg('vrc', 'chatbox', 'm', 'x', '标签', false), {}).kind, 'vrc', '没有 sys- 的老 id')
    const withImg = vrcMsg('m')
    withImg.content.push(imgBlock('media_1731000000101_00ab0101.jpg'))
    assert.deepEqual(A.audienceOfMessage(withImg, {}).media, ['media_1731000000101_00ab0101.jpg'])
  })
  test('vrc 的别的聊天、信封和 id 的渠道对不上：照旧 unknown', () => {
    const k = (m) => A.audienceOfMessage(m, { ownerChat: OWNER })
    for (const chat of ['world', 'chat', 'Chatbox', 'chatbox2', 'game']) {
      const r = k(imMsg('vrc', chat, 'm'))
      assert.equal(r.kind, 'unknown', chat)
      assert.equal(r.why, 'channel', chat)
    }
    const r1 = k(userMsg('（标签 · vrc:chatbox）\nx', 'sys-im-qq-1-2-m'))
    assert.equal(r1.kind, 'unknown')
    assert.equal(r1.why, 'envelope')
    const r2 = k(userMsg('（标签 · qq:group:10001）\nx', 'sys-im-vrc-1-2-m'))
    assert.equal(r2.kind, 'unknown')
    assert.equal(r2.why, 'envelope')
    assert.equal(k(userMsg('没有信封', 'sys-im-vrc-1-2-m')).kind, 'unknown')
  })
  test('常量：种类、已知该挡的、缺省策略、表的那一行', () => {
    assert.ok(A.AUDIENCE_KINDS.includes('vrc'))
    assert.ok(A.KNOWN_GATED.includes('vrc'))
    assert.equal(A.POLICY_DEFAULT.vrc, 'gate')
    const { row, prefix } = A.rowOf('vrc')
    assert.equal(prefix, false)
    assert.deepEqual({ ...row }, { id: 'vrc', match: 'exact', name: 'vrc', origin: 'local-bridge', v: 'args', check: 'vrc-args' })
    assert.equal(A.GATE_TABLE.filter((r) => r.name === 'vrc').length, 1)
    assert.equal(A.selfTest(), 'ok')
  })
  test('gate.json 的 classes 认 vrc；没写就是 gate', () => {
    assert.equal(CFG_ENFORCE.classes.vrc, 'gate')
    assert.equal(CFG({ classes: { vrc: 'watch' } }).classes.vrc, 'watch')
    assert.equal(CFG({ classes: { vrc: 'open' } }).classes.vrc, 'open')
    assert.equal(CFG({ classes: { vrc: 'nope' } }).classes.vrc, 'gate', '认不得的值不改')
  })
})

describe('V2 一轮的汇总：onlyVrc', () => {
  test('只有 vrc：gate、gatedBy 只有 vrc、onlyVrc；不算单一外人聊天', () => {
    const g = TURNS.vrc().gate()
    assert.equal(g.cls, 'gate')
    assert.deepEqual(g.kinds, ['vrc'])
    assert.deepEqual(g.gatedBy, ['vrc'])
    assert.equal(g.onlyVrc, true)
    assert.equal(g.onlyMc, false)
    assert.equal(g.uncertain, false)
    assert.equal(g.single, null)
    assert.equal(g.ownerPresent, false)
  })
  test('各种轮的 onlyVrc', () => {
    const want = {
      owner: false, desk: false, self: false, group: false, guest: false, unknown: false, claude: false, mc: false, empty: false,
      vrc: true, 'vrc+owner': true, 'vrc+self': true, 'vrc+claude': true,
      'vrc+group': false, 'vrc+guest': false, 'vrc+mc': false, 'vrc+unknown': false, 'vrc+after': false,
    }
    for (const [k, mk] of Object.entries(TURNS)) assert.equal(mk().gate().onlyVrc, want[k], k)
    assert.equal(A.turnGate(null).onlyVrc, false, '表丢了')
    assert.equal(TURNS['vrc+owner']().gate().ownerPresent, true)
    assert.equal(TURNS['vrc+mc']().gate().onlyMc, false, 'vrc 在场，mc 也不算只有公屏')
  })
  test('classes 改了 vrc：open 时只有 vrc 的轮是 open；watch 时 onlyVrc 是 false', () => {
    const go = TURNS.vrc().gate(CFG({ classes: { vrc: 'open' } }))
    assert.equal(go.cls, 'open')
    assert.equal(go.onlyVrc, false)
    const gw = TURNS.vrc().gate(CFG({ classes: { vrc: 'watch' } }))
    assert.equal(gw.cls, 'watch')
    assert.equal(gw.onlyVrc, false)
  })
})

describe('V3 判定：六个 action × 各种轮', () => {
  const OPEN = ['owner', 'desk', 'self']
  const BORROW_OK = ['vrc', 'vrc+owner', 'vrc+self', 'vrc+claude']
  test('主人的轮、open 的轮不查表：一律 pass', () => {
    for (const k of OPEN) {
      const g = TURNS[k]().gate()
      assert.equal(g.cls, 'open', k)
      for (const act of [...RELEASE, ...BORROW, 'jump']) {
        const v = A.toolVerdict(vrcCall({ action: act }), g, vctx)
        assert.equal(v.verdict, 'pass', `${k}|${act}`)
        assert.equal(v.rule, 'open')
        assert.equal(A.finalVerdict(v, g, { mode: 'enforce' }), 'pass')
      }
    }
  })
  test('free / stop / leave：不是 open 的轮一律放（交还和停下不拦）', () => {
    for (const k of Object.keys(TURNS).filter((x) => !OPEN.includes(x))) {
      const g = TURNS[k]().gate()
      for (const act of RELEASE) {
        const v = A.toolVerdict(vrcCall({ action: act }), g, vctx)
        assert.equal(v.verdict, 'allow', `${k}|${act}`)
        assert.equal(v.rule, 'vrc:vrc-release')
        assert.equal(v.needArgs, true)
        assert.equal(v.row, 'vrc')
        assert.equal(v.origin, 'local-bridge')
        for (const mode of ['enforce', 'audit']) for (const downgrade of [null, 'uncertain-only', 'all']) {
          assert.equal(A.finalVerdict(v, g, { mode, downgrade }), 'allow', `${k}|${act}|${mode}|${downgrade}`)
        }
      }
    }
    const lost = A.turnGate(null)
    for (const act of RELEASE) assert.equal(A.toolVerdict(vrcCall({ action: act }), lost, vctx).verdict, 'allow', '表丢了也放：' + act)
  })
  test('join / do / look：只在受门管的全是 vrc、没有认不清的轮放', () => {
    for (const k of Object.keys(TURNS).filter((x) => !OPEN.includes(x))) {
      const g = TURNS[k]().gate()
      for (const act of BORROW) {
        const v = A.toolVerdict(vrcCall({ action: act }), g, vctx)
        const fin = A.finalVerdict(v, g, { mode: 'enforce' })
        if (BORROW_OK.includes(k)) {
          assert.equal(v.verdict, 'allow', `${k}|${act}`)
          assert.equal(v.rule, 'vrc:vrc-round')
          assert.equal(fin, 'allow')
        } else {
          assert.equal(v.verdict, 'deny', `${k}|${act}`)
          assert.equal(v.rule, 'vrc:not-vrc-round')
          assert.equal(fin, k === 'claude' ? 'would-deny' : 'deny', `${k}|${act}`)
          assert.equal(A.finalVerdict(v, g, { mode: 'audit' }), 'would-deny')
        }
      }
    }
    for (const act of BORROW) assert.equal(A.toolVerdict(vrcCall({ action: act }), A.turnGate(null), vctx).verdict, 'deny', '表丢了：' + act)
  })
  test('真挡时的计数类别：有 vrc 在场的挡不算主人轮误挡', () => {
    const cls = (k) => {
      const g = TURNS[k]().gate()
      const v = A.toolVerdict(vrcCall({ action: 'join' }), g, vctx)
      return A.blockClassOf(A.finalVerdict(v, g, { mode: 'enforce' }), v, g)
    }
    assert.equal(cls('vrc+group'), null)
    assert.equal(cls('vrc+unknown'), null, 'gatedBy 里有 vrc')
    assert.equal(cls('unknown'), 'uncertainBlocked')
    assert.equal(cls('group'), null)
    const og = turnWith(vrcMsg(), imMsg('qq', 'private:20002', 'a'), imMsg('qq', 'group:10001', 'm')).gate()
    const ov = A.toolVerdict(vrcCall({ action: 'do', motion: 'waves' }), og, vctx)
    assert.equal(A.blockClassOf(A.finalVerdict(ov, og, { mode: 'enforce' }), ov, og), 'ownerPresentBlocked')
  })
  test('classes 改了 vrc：open 时只有 vrc 的轮 pass；watch 时借号的几样只记不挡、交还照放', () => {
    const go = TURNS.vrc().gate(CFG({ classes: { vrc: 'open' } }))
    assert.equal(A.toolVerdict(vrcCall({ action: 'join' }), go, vctx).verdict, 'pass')
    const gw = TURNS.vrc().gate(CFG({ classes: { vrc: 'watch' } }))
    const vj = A.toolVerdict(vrcCall({ action: 'join' }), gw, vctx)
    assert.equal(vj.verdict, 'deny')
    assert.equal(A.finalVerdict(vj, gw, { mode: 'enforce' }), 'would-deny')
    assert.equal(A.toolVerdict(vrcCall({ action: 'free' }), gw, vctx).verdict, 'allow')
  })
})

describe('V4 参数的形状', () => {
  const G = () => TURNS.group().gate()
  const V = () => TURNS.vrc().gate()
  const rule = (args, g = G()) => A.toolVerdict(vrcCall(args), g, vctx)
  test('没有 action、action 不是字符串：拒（vrc 的轮也拒）', () => {
    for (const g of [G(), V()]) {
      for (const [args, why] of [
        [{}, 'action:none'], [{ action: null }, 'action:none'], [undefined, 'action:none'], [null, 'action:none'],
        [{ action: 1 }, 'action:type'], [{ action: true }, 'action:type'], [{ action: ['free'] }, 'action:type'],
        [{ action: { op: 'free' } }, 'action:type'],
      ]) {
        const v = rule(args, g)
        assert.equal(v.verdict, 'deny', JSON.stringify(args))
        assert.equal(v.rule, 'vrc:' + why, JSON.stringify(args))
      }
    }
  })
  test('action 不是那六个词（大小写、空白、别的词）：拒', () => {
    for (const g of [G(), V()]) {
      for (const act of ['', ' free', 'free ', 'FREE', 'Stop', 'jump', 'say', 'leave\n', 'join2', '__proto__', 'constructor']) {
        const v = rule({ action: act }, g)
        assert.equal(v.verdict, 'deny', JSON.stringify(act))
        assert.equal(v.rule, 'vrc:action:other', JSON.stringify(act))
      }
    }
  })
  test('参数不是对象：拒；JSON 字符串照解', () => {
    for (const args of ['不是 JSON', '[]', '"free"', ['free'], 7]) {
      const v = rule(args)
      assert.equal(v.verdict, 'deny', JSON.stringify(args))
      assert.equal(v.rule, 'vrc:args-bad', JSON.stringify(args))
      assert.equal(v.needArgs, true)
    }
    assert.equal(rule('{"action":"free"}').verdict, 'allow')
    assert.equal(rule('{"action":"join"}').verdict, 'deny')
    assert.equal(rule('{"action":"join"}', V()).verdict, 'allow')
  })
  test('别的键不看：多写的键挡不住交还，也放不开借号', () => {
    assert.equal(rule({ action: 'free', motion: 'waves', reason: '多写的' }).verdict, 'allow')
    assert.equal(rule({ action: 'stop', once: 'yes', seconds: -1 }).verdict, 'allow')
    assert.equal(rule({ action: 'do', motion: 'waves with the right hand', once: true }).verdict, 'deny')
    assert.equal(rule({ action: 'do', steps: ['sits down', 'stands up'], seconds: 2 }, V()).verdict, 'allow')
    assert.equal(rule({ action: 'look', extra: { a: 1 } }, V()).verdict, 'allow')
  })
})

describe('V5 表前面的几步照旧', () => {
  test('她看不到 vrc：pass（照旧由桥和宿主回话）', () => {
    const g = TURNS.group().gate()
    for (const c of [{ visible: () => false }, { hidden: ['vrc'] }, { hidden: new Set(['vrc']) }]) {
      const v = A.toolVerdict(vrcCall({ action: 'join' }), g, c)
      assert.equal(v.verdict, 'pass')
      assert.equal(v.rule, 'invisible')
    }
  })
  test('blockTools 写了 vrc：连交还也挡（用户手加的在表前面）；allowTools 写了 vrc：借号的也放', () => {
    const g = TURNS.group().gate()
    const blocked = A.toolVerdict(vrcCall({ action: 'free' }), g, { ...vctx, config: CFG({ blockTools: ['vrc'] }) })
    assert.equal(blocked.verdict, 'deny')
    assert.equal(blocked.rule, 'blockTools')
    const allowed = A.toolVerdict(vrcCall({ action: 'join' }), g, { ...vctx, config: CFG({ allowTools: ['vrc'] }) })
    assert.equal(allowed.verdict, 'allow')
    assert.equal(allowed.rule, 'allowTools')
  })
  test('heard 那一步只管 her_recall：vrc 照表判', () => {
    const g = TURNS.vrc().gate()
    assert.equal(A.toolVerdict(vrcCall({ action: 'join' }), g, { ...vctx, heard: true }).verdict, 'allow')
    const r = A.toolVerdict({ name: 'her_recall', arguments: {} }, g, { ...vctx, heard: true })
    assert.equal(r.verdict, 'deny')
    assert.equal(r.rule, 'her_recall:heard')
  })
  test('mc 和 vrc 互不放：只有 vrc 的轮 mc 照挡，只有 mc 的轮借号的 vrc 照挡', () => {
    assert.equal(A.toolVerdict({ name: 'mc', arguments: { action: 'look' } }, TURNS.vrc().gate(), vctx).verdict, 'deny')
    assert.equal(A.toolVerdict(vrcCall({ action: 'join' }), TURNS.mc().gate(), vctx).verdict, 'deny')
    assert.equal(A.toolVerdict(vrcCall({ action: 'free' }), TURNS.mc().gate(), vctx).verdict, 'allow')
  })
})
