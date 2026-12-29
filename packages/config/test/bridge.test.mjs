// bridge.test.mjs：schema 2 的 bridge 段、bridgeView()、ledgerRootOf() 的单元测试（node:test，零依赖）。
// - 只写系统临时目录下的 mochi-config-bridge-*，跑完删掉（KEEP=1 留着）。
// - 号、名字、路径全是编的（假号段 10000–10099、20000–20099、30000–30099）；测试里主人的叫法用「兔」。
// - 临时目录或被测的模块在真家目录的 .dsh、.dsh-fish、.dsh-fish-ledger 下面时，开头就拒跑。

import { test, describe, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const MOD = process.env.MOCHI_CONFIG_MODULE || path.join(HERE, '..', 'index.mjs')

const WIN = process.platform === 'win32'
const ck = (p) => (WIN ? path.resolve(p).toLowerCase() : path.resolve(p))
const under = (p, dir) => ck(p) === ck(dir) || ck(p).startsWith(ck(dir) + path.sep)
const REAL_HOME = os.userInfo().homedir
for (const bad of ['.dsh', '.dsh-fish', '.dsh-fish-ledger'].map((d) => path.join(REAL_HOME, d))) {
  if (under(os.tmpdir(), bad) || under(MOD, bad)) {
    console.error('拒跑：临时目录或被测模块在 ' + bad + ' 下面')
    process.exit(2)
  }
}
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mochi-config-bridge-'))
after(() => {
  if (process.env.KEEP === '1') { console.log('# 留着测试目录：' + TMP); return }
  if (under(TMP, os.tmpdir()) && path.basename(TMP).startsWith('mochi-config-bridge-')) fs.rmSync(TMP, { recursive: true, force: true })
})

const C = await import(pathToFileURL(MOD).href)
const C2 = await import(pathToFileURL(MOD).href + '?second-instance')
delete process.env[C.ENV_VAR]

// ---------------------------------------------------------------- 夹具（编的）

const OWNER_QQ = '10001'
const OWNER_QQ2 = '10002'
const HER_QQ = '20000'
const HER_QQ2 = '20001'
const G1 = '30001'
const G2 = '30002'
const FAKE_HOME = path.join(TMP, 'home')
fs.mkdirSync(FAKE_HOME)
const NOARGS = { argv: [], env: {} }

// 视图的键（顺序也算）：第 54 条 LB_ID 的 18 个键，加上 groups、privateDirs、memSyncedUntil、notes
const LB_ID_KEYS = ['ok', 'why', 'ownerQq', 'label', 'fallback', 'fullName', 'marks', 'shownLike', 'selfQq', 'selfName', 'nameTrigger', 'profile',
  'exampleGroup', 'helperModel', 'replier', 'ledgerRoot', 'blockBridgeDir', 'features']
const VIEW_KEYS = ['ok', 'why', 'ownerQq', 'label', 'fallback', 'fullName', 'marks', 'shownLike', 'selfQq', 'selfName', 'nameTrigger', 'profile',
  'groups', 'exampleGroup', 'helperModel', 'replier', 'ledgerRoot', 'blockBridgeDir', 'privateDirs', 'features', 'memSyncedUntil', 'notes']
// 第 54 条的 15 个功能开关，加上 10 个新的
const OLD_FEATURES = ['helper', 'sts', 'mc', 'doubao', 'watch', 'wincu', 'teach', 'replier', 'qzoneRead', 'qzoneWrite', 'bilingual', 'desk', 'modelPin', 'life', 'heMark']
const NEW_FEATURES = ['vrc', 'wakeWords', 'memNarrow', 'biliHumanismOnly', 'memewikiTrim', 'changeLog', 'shadowCompare', 'dnsLimit', 'memeProbe', 'knowFirstDrop']

const full = () => ({
  schema: 2,
  owner: { displayName: '兔', ids: { qq: [OWNER_QQ], bili: ['12345678'] } },
  companion: { name: '大肥鱼', ids: { qq: [HER_QQ] } },
  ledgerRoot: '~/ledger',
  bridge: {
    $comment: '编的',
    profile: 'fishy',
    ownerLabel: { fallback: '主人', fullName: '兔兔', marks: ['兔'], shownLike: ['兔', '免'] },
    groups: { allow: [G1, G2], example: G1, nameTrigger: '大肥鱼|fatfish' },
    helper: { model: { provider: 'example-provider', model: 'example-model' } },
    replier: { name: '回复器', nicknames: '小鱼,肥鱼', persona: '编的人设', baseUrl: 'http://127.0.0.1:18000/v1' },
    privacy: { blockBridgeDir: false },
    privateDirs: ['~/secret', '~/secret/', path.join(TMP, 'other')],
    features: { helper: true, sts: false, vrc: true, shadowCompare: true },
    memSyncedUntil: '2030-01-31',
  },
})

let n = 0
const writeJson = (obj) => {
  const f = path.join(TMP, `identity-${++n}.json`)
  fs.writeFileSync(f, JSON.stringify(obj, null, 2))
  return f
}
const load = (obj) => C.loadIdentity({ file: writeJson(obj), home: FAKE_HOME, env: {} })
const view = (obj, opts = NOARGS) => C.bridgeView(load(obj), opts)
const mutated = (fn) => { const o = full(); fn(o); return o }

function assertInvalid (fn) {
  const r = load(mutated(fn))
  assert.equal(r.ok, false)
  assert.equal(C.bridgeView(r, NOARGS).memSyncedUntil, null)
  assert.equal(r.owner, null)
  assert.equal(r.bridge, null)
  assert.ok(r.problems.length > 0)
  const v = C.bridgeView(r, NOARGS)
  assertViewNoOwner(v)
  assert.equal(v.why, 'invalid')
  return r
}

function assertViewNoOwner (v) {
  assert.deepEqual(Object.keys(v), VIEW_KEYS)
  assert.ok(Object.isFrozen(v))
  assert.equal(v.ok, false)
  assert.ok(typeof v.why === 'string' && v.why !== '')
  assert.equal(v.ownerQq, '0')
  assert.equal(v.selfQq, '0')
  assert.equal(v.label, '主人')
  assert.equal(v.fallback, '主人')
  assert.equal(v.fullName, null)
  assert.equal(v.marks, null)
  assert.equal(v.shownLike, null)
  assert.equal(v.selfName, null)
  assert.equal(v.nameTrigger, null)
  assert.equal(v.groups, null)
  assert.equal(v.exampleGroup, null)
  assert.equal(v.helperModel, null)
  assert.equal(v.replier, null)
  assert.equal(v.blockBridgeDir, true)
  assert.deepEqual(Object.keys(v.features), [...OLD_FEATURES, ...NEW_FEATURES])
  assert.ok(Object.values(v.features).every((x) => x === false))
  assert.ok(Object.isFrozen(v.features) && Object.isFrozen(v.privateDirs) && Object.isFrozen(v.notes))
  assert.deepEqual([...v.notes], [])
}

// ---------------------------------------------------------------- 形状

describe('视图的形状', () => {
  test('键、顺序和第 54 条对得上；导出的常量就是这些', () => {
    assert.deepEqual([...C.BRIDGE_VIEW_KEYS], VIEW_KEYS)
    for (const k of LB_ID_KEYS) assert.ok(VIEW_KEYS.includes(k), k)
    assert.deepEqual([...C.BRIDGE_FEATURES], [...OLD_FEATURES, ...NEW_FEATURES])
    assert.equal(C.BRIDGE_FEATURES.length, 25)
    assert.equal(C.SCHEMA, 2)
    assert.deepEqual([...C.SCHEMAS], [1, 2])
    assert.ok(Object.isFrozen(C.BRIDGE_FEATURES) && Object.isFrozen(C.BRIDGE_VIEW_KEYS))
  })

  test('整份 schema 2：每个键的值', () => {
    const r = load(full())
    assert.equal(r.ok, true, r.problems.join('；'))
    assert.equal(r.schema, 2)
    const v = C.bridgeView(r, NOARGS)
    assert.deepEqual(Object.keys(v), VIEW_KEYS)
    assert.equal(v.ok, true)
    assert.equal(v.why, null)
    assert.equal(v.ownerQq, OWNER_QQ)
    assert.equal(v.label, '兔')
    assert.equal(v.fallback, '主人')
    assert.equal(v.fullName, '兔兔')
    assert.deepEqual([...v.marks], ['兔'])
    assert.deepEqual([...v.shownLike], ['兔', '免'])
    assert.equal(v.selfQq, HER_QQ)
    assert.equal(v.selfName, '大肥鱼')
    assert.ok(v.nameTrigger instanceof RegExp)
    assert.equal(v.nameTrigger.flags, 'i')
    assert.equal(v.nameTrigger.source, '大肥鱼|fatfish')
    assert.ok(v.nameTrigger.test('hi FatFish'))
    assert.equal(v.profile, 'fishy')
    assert.deepEqual([...v.groups], [G1, G2])
    assert.equal(v.exampleGroup, G1)
    assert.deepEqual({ ...v.helperModel }, { provider: 'example-provider', model: 'example-model' })
    assert.deepEqual({ ...v.replier }, { name: '回复器', nicknames: '小鱼,肥鱼', persona: '编的人设', baseUrl: 'http://127.0.0.1:18000/v1' })
    assert.equal(v.ledgerRoot, path.join(FAKE_HOME, 'ledger'))
    assert.equal(v.blockBridgeDir, false)
    assert.deepEqual([...v.privateDirs], [path.join(FAKE_HOME, 'secret'), path.resolve(path.join(TMP, 'other'))])
    assert.deepEqual(Object.keys(v.features), [...OLD_FEATURES, ...NEW_FEATURES])
    for (const k of C.BRIDGE_FEATURES) assert.equal(v.features[k], ['helper', 'vrc', 'shadowCompare'].includes(k), k)
    assert.equal(v.memSyncedUntil, '2030-01-31')
    assert.equal(r.bridge.memSyncedUntil, '2030-01-31')
    assert.deepEqual([...v.notes], [])
  })

  test('冻住：视图和里面的数组、对象', () => {
    const v = view(full())
    for (const x of [v, v.marks, v.shownLike, v.groups, v.helperModel, v.replier, v.privateDirs, v.features]) assert.ok(Object.isFrozen(x))
    assert.throws(() => { 'use strict'; v.features.teach = true })
    assert.throws(() => { 'use strict'; v.groups.push('30003') })
    assert.equal(v.features.teach, false)
  })

  test('nameTrigger 每次现编：两个视图不共用一个正则', () => {
    const r = load(full())
    const a = C.bridgeView(r, NOARGS)
    const b = C.bridgeView(r, NOARGS)
    assert.notEqual(a.nameTrigger, b.nameTrigger)
    assert.equal(r.bridge.groups.nameTrigger, '大肥鱼|fatfish') // 身份结果里存的是字符串
  })

  test('功能开关 dnsLimit、memeProbe：缺省关，写了 true 才开，各管各的；示例文件里都写着 false', () => {
    const v0 = view(full())
    assert.equal(v0.features.dnsLimit, false)
    assert.equal(v0.features.memeProbe, false)
    const v1 = view(mutated((o) => { o.bridge.features.dnsLimit = true }))
    assert.equal(v1.ok, true)
    assert.equal(v1.features.dnsLimit, true)
    assert.equal(v1.features.memeProbe, false)
    const v2 = view(mutated((o) => { o.bridge.features.memeProbe = true }))
    assert.equal(v2.features.dnsLimit, false)
    assert.equal(v2.features.memeProbe, true)
    const v3 = view(mutated((o) => { o.bridge.features = { dnsLimit: true, memeProbe: true } }))
    assert.deepEqual(C.BRIDGE_FEATURES.filter((k) => v3.features[k]), ['dnsLimit', 'memeProbe'])
    assertInvalid((o) => { o.bridge.features.dnsLimit = 'true' })
    assertInvalid((o) => { o.bridge.features.memeProbe = 1 })
    // 没有主人：写了 true 也是关的
    const none = view(mutated((o) => { o.owner = null; delete o.bridge.ownerLabel; o.bridge.features = { dnsLimit: true, memeProbe: true } }))
    assert.equal(none.ok, false)
    assert.equal(none.features.dnsLimit, false)
    assert.equal(none.features.memeProbe, false)
    const ex = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'example.identity.json'), 'utf8'))
    assert.deepEqual(Object.keys(ex.bridge.features), C.BRIDGE_FEATURES.slice())
    assert.ok(Object.values(ex.bridge.features).every((x) => x === false))
  })

  test('功能开关 knowFirstDrop：排在 memeProbe 后面；缺省关，写了 true 才开；没有主人时是关的', () => {
    assert.deepEqual(C.BRIDGE_FEATURES.slice(-3), ['dnsLimit', 'memeProbe', 'knowFirstDrop'])
    assert.equal(view(full()).features.knowFirstDrop, false)
    const on = view(mutated((o) => { o.bridge.features = { knowFirstDrop: true } }))
    assert.equal(on.ok, true)
    assert.deepEqual(C.BRIDGE_FEATURES.filter((k) => on.features[k]), ['knowFirstDrop'])
    assertInvalid((o) => { o.bridge.features.knowFirstDrop = 'true' })
    assertInvalid((o) => { o.bridge.features.knowFirstDrop = null })
    const none = view(mutated((o) => { o.owner = null; delete o.bridge.ownerLabel; o.bridge.features = { knowFirstDrop: true } }))
    assert.equal(none.ok, false)
    assert.equal(none.features.knowFirstDrop, false)
  })

  test('功能开关：没写的都是 false；认不得的键、不是布尔的都算错', () => {
    const v = view(mutated((o) => { delete o.bridge.features }))
    assert.equal(v.ok, true)
    assert.ok(Object.values(v.features).every((x) => x === false))
    assertInvalid((o) => { o.bridge.features.fly = true })
    assertInvalid((o) => { o.bridge.features.helper = 'true' })
    assertInvalid((o) => { o.bridge.features.helper = 1 })
    assertInvalid((o) => { o.bridge.features = [] })
    assertInvalid((o) => { o.bridge.features = JSON.parse('{"__proto__":{"teach":true}}') }) // 文件里写成 __proto__ 键的
  })
})

// ---------------------------------------------------------------- schema 1 照读

describe('schema 1 的老文件', () => {
  const v1 = () => ({ schema: 1, owner: { displayName: '店长', ids: { qq: [OWNER_QQ] } }, companion: { ids: { qq: [HER_QQ] } }, ledgerRoot: '~/ledger' })

  test('照读；bridge 当没有：功能全关、blockBridgeDir true、叫法照 displayName', () => {
    const r = load(v1())
    assert.equal(r.ok, true)
    assert.equal(r.schema, 1)
    assert.equal(r.bridge, null)
    const v = C.bridgeView(r, NOARGS)
    assert.equal(v.ok, true)
    assert.equal(v.ownerQq, OWNER_QQ)
    assert.equal(v.label, '店长')
    assert.equal(v.fallback, '主人')
    assert.equal(v.selfQq, HER_QQ)
    assert.equal(v.selfName, null) // 没写 name：缺省的「大肥鱼」不算写死
    assert.equal(v.blockBridgeDir, true)
    assert.equal(v.groups, null)
    assert.equal(v.replier, null)
    assert.equal(v.ledgerRoot, path.join(FAKE_HOME, 'ledger'))
    assert.ok(Object.values(v.features).every((x) => x === false))
    assert.equal(v.memSyncedUntil, null)
  })

  test('名字桥没法用：只退回缺省的叫法，主人的号照认', () => {
    const o = v1()
    o.owner.displayName = '兔（店长）' // 带括号
    o.companion.name = '它'
    const r = load(o)
    assert.equal(r.ok, true)
    assert.equal(C.speakerOf(r, 'qq', OWNER_QQ), 'owner')
    const v = C.bridgeView(r, NOARGS)
    assert.equal(v.ok, true)
    assert.equal(v.ownerQq, OWNER_QQ)
    assert.equal(v.label, null)
    assert.equal(v.fallback, '主人')
    assert.equal(v.selfName, null)
    assert.deepEqual([...v.notes], ['owner.displayName', 'companion.name'])
  })

  test('长一点的外文名字能用；带空格的退回缺省叫法', () => {
    const o = v1()
    o.owner.displayName = 'Mary Ann'
    o.companion.name = 'Christopher'
    const v = view(o)
    assert.equal(v.ok, true)
    assert.equal(v.label, null)
    assert.equal(v.selfName, 'Christopher')
    assert.deepEqual([...v.notes], ['owner.displayName'])
  })

  test('schema 2 不写 bridge 段：和 schema 1 一样', () => {
    const o = v1()
    o.schema = 2
    const v = view(o)
    assert.equal(v.ok, true)
    assert.equal(v.label, '店长')
    assert.ok(Object.values(v.features).every((x) => x === false))
    assert.equal(v.memSyncedUntil, null)
    const o2 = { ...o, bridge: null }
    assert.equal(view(o2).ok, true)
    assert.equal(view(o2).memSyncedUntil, null)
  })
})

// ---------------------------------------------------------------- 任何一处不对 = 没有主人

describe('桥这边没有主人', () => {
  test('owner 是 null：没有主人，功能全关；根、profile、多封的目录照配置', () => {
    const v = view(mutated((o) => { o.owner = null; delete o.bridge.ownerLabel }))
    assertViewNoOwner(v)
    assert.equal(v.why, 'no-owner')
    assert.equal(v.ledgerRoot, path.join(FAKE_HOME, 'ledger'))
    assert.equal(v.profile, 'fishy')
    assert.equal(v.privateDirs.length, 2)
    assert.equal(v.memSyncedUntil, '2030-01-31')
  })

  test('主人没有 QQ 号（只用 Telegram）：QQ 上谁都不算主人，名字和功能照用', () => {
    const v = view(mutated((o) => { o.owner.ids = { telegram: ['123456789'] } }))
    assert.equal(v.ok, true)
    assert.equal(v.ownerQq, '0')
    assert.equal(v.label, '兔')
    assert.equal(v.features.helper, true)
    assert.equal(v.blockBridgeDir, false)
    assert.deepEqual([...v.notes], ['no-qq'])
  })

  test('主人写了几个 QQ 号：桥只认第一个，记下来', () => {
    const v = view(mutated((o) => { o.owner.ids.qq.push(OWNER_QQ2) }))
    assert.equal(v.ok, true)
    assert.equal(v.ownerQq, OWNER_QQ)
    assert.deepEqual([...v.notes], ['many-qq'])
  })

  test('读不到、不是 JSON、没给文件：why 照传', () => {
    assert.equal(C.bridgeView(C.loadIdentity({ env: {} }), NOARGS).why, 'no-file')
    const f = path.join(TMP, 'not-json.json')
    fs.writeFileSync(f, '{')
    const v = C.bridgeView(C.loadIdentity({ file: f, env: {} }), NOARGS)
    assertViewNoOwner(v)
    assert.equal(v.why, 'not-json')
    assert.equal(v.ledgerRoot, null)
    assert.equal(C.bridgeView(C.loadIdentity({ file: path.join(TMP, 'none.json'), env: {} }), NOARGS).why, 'unreadable')
  })

  test('不是本模块造的结果（拼的、拷贝的、另一份模块造的）', () => {
    const r = load(full())
    for (const x of [undefined, null, 0, 'x', {}, { ...r }, JSON.parse(JSON.stringify(r)), C2.loadIdentity({ file: writeJson(full()), env: {} })]) {
      const v = C.bridgeView(x, NOARGS)
      assertViewNoOwner(v)
      assert.equal(v.why, 'not-identity')
      assert.equal(v.ledgerRoot, null)
    }
  })

  test('怪输入不抛错', () => {
    const trap = new Proxy({}, { get () { throw new Error('boom') }, has () { throw new Error('boom') } })
    for (const x of [trap, Object.create(null)]) assert.equal(C.bridgeView(x, NOARGS).ok, false)
    assert.equal(C.bridgeView(load(full()), trap).ok, true)
    assert.equal(C.bridgeView(load(full()), { argv: trap, env: trap }).ok, true)
    assert.doesNotThrow(() => C.ledgerRootOf(trap, trap))
  })
})

// ---------------------------------------------------------------- bridge 段写得不对 = 整份不认

describe('bridge 段的规矩', () => {
  test('认不得的键（各层）', () => {
    assertInvalid((o) => { o.bridge.profiles = 'x' })
    assertInvalid((o) => { o.bridge.ownerLabel.label = '兔' })
    assertInvalid((o) => { o.bridge.groups.list = [] })
    assertInvalid((o) => { o.bridge.helper.provider = 'x' })
    assertInvalid((o) => { o.bridge.helper.model.effort = 'max' })
    assertInvalid((o) => { o.bridge.replier.url = 'http://127.0.0.1/' })
    assertInvalid((o) => { o.bridge.privacy.blockAll = true })
    assertInvalid((o) => { o.bridge = [] })
    assertInvalid((o) => { o.bridge = 'x' })
  })

  test('叫法：写了 bridge 段，名字桥没法用也不连累别的；全名、记号跟着叫法一起不用', () => {
    for (const bad of ['Rabbit Owner', '兔\\u3000兔', '她', 'TA', '你', '兔·兔', '兔:', '「兔」', '字'.repeat(25), 'a/b', '兔!']) {
      const v = view(mutated((o) => { o.owner.displayName = JSON.parse(`"${bad}"`) }))
      assert.equal(v.ok, true, bad)
      assert.equal(v.ownerQq, OWNER_QQ)
      assert.equal(v.features.helper, true)
      assert.equal(v.label, null, bad)
      assert.equal(v.fullName, null)
      assert.equal(v.marks, null)
      assert.deepEqual([...v.notes], ['owner.displayName'])
    }
    assertInvalid((o) => { o.owner.displayName = '' })
    for (const bad of ['大（肥）鱼', '它']) {
      const v = view(mutated((o) => { o.companion.name = bad }))
      assert.equal(v.ok, true)
      assert.equal(v.selfName, null)
      assert.deepEqual([...v.notes], ['companion.name'])
    }
    assert.equal(view(mutated((o) => { o.owner.displayName = '字'.repeat(24) })).label, '字'.repeat(24))
  })

  test('叫法：NFC 规整以后再核', () => {
    const decomposed = 'é' // 组合形式的 é：NFC 以后是一个字
    const v = view(mutated((o) => { o.owner.displayName = decomposed; delete o.bridge.ownerLabel }))
    assert.equal(v.ok, true)
    assert.equal(v.label, 'é')
  })

  test('没写 displayName = 不写死叫法：label 是 null；全名、单字记号就不许写', () => {
    const v = view(mutated((o) => { delete o.owner.displayName; delete o.bridge.ownerLabel.fullName; delete o.bridge.ownerLabel.marks; delete o.bridge.ownerLabel.shownLike }))
    assert.equal(v.ok, true)
    assert.equal(v.label, null)
    assert.equal(v.fallback, '主人')
    assert.equal(v.fullName, null)
    assert.equal(v.marks, null)
    assertInvalid((o) => { delete o.owner.displayName; delete o.bridge.ownerLabel.marks; delete o.bridge.ownerLabel.shownLike })
    assertInvalid((o) => { delete o.owner.displayName; delete o.bridge.ownerLabel.fullName })
  })

  test('ownerLabel：fallback、fullName 照叫法的规矩；记号是 1–16 个单字；shownLike 要先有 marks', () => {
    assert.equal(view(mutated((o) => { o.bridge.ownerLabel.fallback = '管理员' })).fallback, '管理员')
    assert.equal(view(mutated((o) => { delete o.bridge.ownerLabel })).fallback, '主人')
    assertInvalid((o) => { o.bridge.ownerLabel.fallback = '他' })
    assertInvalid((o) => { o.bridge.ownerLabel.fallback = '' })
    assertInvalid((o) => { o.bridge.ownerLabel.fullName = '兔\u3000兔' })
    assertInvalid((o) => { o.bridge.ownerLabel.marks = [] })
    assertInvalid((o) => { o.bridge.ownerLabel.marks = ['兔兔'] })
    assertInvalid((o) => { o.bridge.ownerLabel.marks = ['·'] })
    assertInvalid((o) => { o.bridge.ownerLabel.marks = Array(17).fill('兔') })
    assertInvalid((o) => { o.bridge.ownerLabel.marks = '兔' })
    assertInvalid((o) => { delete o.bridge.ownerLabel.marks })
    assertInvalid((o) => { o.bridge.ownerLabel = [] })
    const v = view(mutated((o) => { delete o.bridge.ownerLabel.shownLike }))
    assert.deepEqual([...v.marks], ['兔'])
    assert.equal(v.shownLike, null)
  })

  test('groups：群号写成字符串、不重复、最多 200；example 要在 allow 里；nameTrigger 是 400 字以内的合法正则', () => {
    assertInvalid((o) => { o.bridge.groups.allow = [30001] })
    assertInvalid((o) => { o.bridge.groups.allow = [G1, G1] })
    assertInvalid((o) => { o.bridge.groups.allow = ['0300'] })
    assertInvalid((o) => { o.bridge.groups.allow = Array.from({ length: 201 }, (_, i) => String(40000 + i)) })
    assertInvalid((o) => { o.bridge.groups.example = '30003' })
    assertInvalid((o) => { o.bridge.groups.example = 30001 })
    assertInvalid((o) => { o.bridge.groups.allow = []; o.bridge.groups.example = G1 })
    assertInvalid((o) => { o.bridge.groups.nameTrigger = '(' })
    assertInvalid((o) => { o.bridge.groups.nameTrigger = '' })
    assertInvalid((o) => { o.bridge.groups.nameTrigger = 'a'.repeat(401) })
    const okMax = view(mutated((o) => { o.bridge.groups.nameTrigger = 'a'.repeat(400) }))
    assert.equal(okMax.ok, true)
    const noAllow = view(mutated((o) => { delete o.bridge.groups.allow }))
    assert.equal(noAllow.groups, null)
    assert.equal(noAllow.exampleGroup, G1)
    const empty = view(mutated((o) => { o.bridge.groups = {} }))
    assert.equal(empty.groups, null)
    assert.equal(empty.exampleGroup, null)
    assert.equal(empty.nameTrigger, null)
    assert.equal(view(mutated((o) => { o.bridge.groups.allow = []; delete o.bridge.groups.example })).groups.length, 0)
  })

  test('helper.model：provider、model 都要 1–120 个字', () => {
    assertInvalid((o) => { delete o.bridge.helper.model.provider })
    assertInvalid((o) => { o.bridge.helper.model.model = '' })
    assertInvalid((o) => { o.bridge.helper.model.model = 'm'.repeat(121) })
    assertInvalid((o) => { o.bridge.helper.model = 'x' })
    assert.equal(view(mutated((o) => { o.bridge.helper = {} })).helperModel, null)
  })

  test('replier：要 name；nicknames、persona 可省（缺省空串）；baseUrl 只认不带口令的 http(s)', () => {
    assertInvalid((o) => { delete o.bridge.replier.name })
    assertInvalid((o) => { o.bridge.replier.name = 'n'.repeat(41) })
    assertInvalid((o) => { o.bridge.replier.nicknames = 'n'.repeat(201) })
    assertInvalid((o) => { o.bridge.replier.persona = 'p'.repeat(1001) })
    assertInvalid((o) => { o.bridge.replier.persona = 1 })
    for (const u of ['ftp://example.com/', 'file:///x', 'http://user:pw@example.com/', 'not a url', '', 'http://' + 'a'.repeat(400) + '.com/']) {
      assertInvalid((o) => { o.bridge.replier.baseUrl = u })
    }
    const v = view(mutated((o) => { o.bridge.replier = { name: '回复器' } }))
    assert.deepEqual({ ...v.replier }, { name: '回复器', nicknames: '', persona: '', baseUrl: null })
    assert.equal(view(mutated((o) => { o.bridge.replier = null })).replier, null)
    assert.equal(view(mutated((o) => { delete o.bridge.replier })).replier, null)
  })

  test('memSyncedUntil：YYYY-MM-DD 而且日历上有这一天；没写、null、写得不合格都是 null，不算错、不影响有没有主人', () => {
    const ok = (val) => {
      const o = mutated((x) => { x.bridge.memSyncedUntil = val })
      const r = load(o)
      assert.equal(r.ok, true, `${JSON.stringify(val)}：整份照认 ${r.problems.join('；')}`)
      assert.deepEqual(r.problems, [])
      const v = C.bridgeView(r, NOARGS)
      assert.equal(v.ok, true, JSON.stringify(val))
      assert.equal(v.ownerQq, OWNER_QQ)
      assert.equal(v.label, '兔')
      assert.equal(v.features.helper, true)
      return v.memSyncedUntil
    }
    for (const d of ['2030-01-31', '2028-02-29', '2031-12-31', '2030-04-30']) assert.equal(ok(d), d)
    const bad = [
      null, '', '2027-02-29', '2030-02-30', '2030-04-31', '2030-13-01', '2030-00-10', '2030-01-00', '2030-01-32',
      '2030-1-5', '30-01-31', '20300131', '2030/01/31', '2030.01.31', ' 2030-01-31', '2030-01-31 ', '2030-01-31\n',
      '2030-01-31T00:00:00Z', '2030-01-31Z', '０２０３０-０１-３１', '2030－01－31', '0099-01-01', '0000-01-01',
      20300131, 0, true, false, {}, [], ['2030-01-31'], { day: '2030-01-31' },
    ]
    for (const d of bad) assert.equal(ok(d), null, JSON.stringify(d))
    const absent = mutated((x) => { delete x.bridge.memSyncedUntil })
    assert.equal(view(absent).ok, true)
    assert.equal(view(absent).memSyncedUntil, null)
    // 写错的 memSyncedUntil 不掩盖别处真的错
    const both = load(mutated((x) => { x.bridge.memSyncedUntil = 'x'; x.bridge.profile = '-bad' }))
    assert.equal(both.ok, false)
    assert.ok(both.problems.some((p) => p.includes('bridge.profile')))
    assert.ok(!both.problems.some((p) => p.includes('memSyncedUntil')))
  })

  test('privacy.blockBridgeDir：缺省 true，只认布尔', () => {
    assert.equal(view(mutated((o) => { delete o.bridge.privacy })).blockBridgeDir, true)
    assert.equal(view(mutated((o) => { o.bridge.privacy = {} })).blockBridgeDir, true)
    assert.equal(view(mutated((o) => { o.bridge.privacy.blockBridgeDir = true })).blockBridgeDir, true)
    assertInvalid((o) => { o.bridge.privacy.blockBridgeDir = 'false' })
    assertInvalid((o) => { o.bridge.privacy.blockBridgeDir = 0 })
  })

  test('privateDirs：绝对路径或 ~/，最多 32 个，去重', () => {
    assertInvalid((o) => { o.bridge.privateDirs = ['relative/dir'] })
    assertInvalid((o) => { o.bridge.privateDirs = ['\\\\server\\share'] })
    assertInvalid((o) => { o.bridge.privateDirs = ['//server/share'] })
    assertInvalid((o) => { o.bridge.privateDirs = '~/x' })
    assertInvalid((o) => { o.bridge.privateDirs = Array.from({ length: 33 }, (_, i) => '~/d' + i) })
    assert.deepEqual([...view(mutated((o) => { delete o.bridge.privateDirs })).privateDirs], [])
  })

  test('profile：宿主说的 → 写的 → --profile → DSH_PROFILE → desktop', () => {
    assertInvalid((o) => { o.bridge.profile = '-x' })
    assertInvalid((o) => { o.bridge.profile = 'a b' })
    assertInvalid((o) => { o.bridge.profile = 'p'.repeat(65) })
    assert.equal(view(full(), { argv: ['--profile', 'other'], env: { DSH_PROFILE: 'env' } }).profile, 'fishy')
    const np = mutated((o) => { delete o.bridge.profile })
    assert.equal(view(np, { argv: ['node', 'x', '--profile', 'cli1'], env: { DSH_PROFILE: 'env1' } }).profile, 'cli1')
    assert.equal(view(np, { argv: ['--profile', '../x'], env: { DSH_PROFILE: 'env1' } }).profile, 'env1')
    assert.equal(view(np, { argv: ['dsh', '--profile=web'], env: {} }).profile, 'web')
    assert.equal(view(full(), { profile: 'web', argv: ['--profile', 'other'], env: {} }).profile, 'web', '宿主说的最准，配置里写的可能是照抄示例的')
    assert.equal(view(full(), { profile: '../x', argv: [], env: {} }).profile, 'fishy')
    assert.equal(view(np, { argv: ['--profile'], env: { DSH_PROFILE: 'bad value' } }).profile, 'desktop')
    assert.equal(view(np, NOARGS).profile, 'desktop')
    assert.equal(C.bridgeView(C.loadIdentity({ env: {} }), { argv: ['--profile', 'cli2'], env: {} }).profile, 'cli2', '没有配置也照命令行')
  })

  test('selfQq：陪伴体的 qq 正好一个才给，不然是 0（桥用连接报上来的号）', () => {
    assert.equal(view(mutated((o) => { delete o.companion.ids })).selfQq, '0')
    assert.equal(view(mutated((o) => { o.companion.ids.qq.push(HER_QQ2) })).selfQq, '0')
    assert.equal(view(mutated((o) => { delete o.companion.ids })).ok, true)
  })

  test('主人和陪伴体的号重了：整份不认', () => {
    assertInvalid((o) => { o.companion.ids.qq = [OWNER_QQ] })
  })
})

// ---------------------------------------------------------------- 证据账的根

describe('ledgerRootOf', () => {
  const H = FAKE_HOME
  const withRoot = load(full())
  const noRoot = load(mutated((o) => { delete o.ledgerRoot }))
  const R = (id, env) => C.ledgerRootOf(id, { env, home: H })

  test('配置写了根：用它；环境变量给的是同一个目录也行，不是就没有根', () => {
    assert.deepEqual({ ...R(withRoot, {}) }, { root: path.join(H, 'ledger'), why: 'identity' })
    assert.deepEqual({ ...R(withRoot, { FISH_LEDGER_DIR: path.join(H, 'ledger') + path.sep }) }, { root: path.join(H, 'ledger'), why: 'identity' })
    assert.deepEqual({ ...R(withRoot, { FISH_LEDGER_DIR: path.join(H, 'elsewhere') }) }, { root: null, why: 'conflict' })
    assert.deepEqual({ ...R(withRoot, { FISH_LEDGER_DIR: 'ledger' }) }, { root: null, why: 'conflict' })
    assert.equal(R(withRoot, { DSH_HOME: path.join(TMP, 'x') }).why, 'identity', '配了根就不看 DSH_HOME')
    assert.ok(Object.isFrozen(R(withRoot, {})))
  })

  test('没配根：环境变量 → 缺省；DSH_HOME 指到别处、设了 DSH_FISH_HOME 时没有缺省根', () => {
    assert.deepEqual({ ...R(noRoot, { FISH_LEDGER_DIR: path.join(H, 'env-root') }) }, { root: path.join(H, 'env-root'), why: 'env' })
    assert.deepEqual({ ...R(noRoot, { FISH_LEDGER_DIR: 'rel' }) }, { root: null, why: 'env-relative' })
    assert.deepEqual({ ...R(noRoot, {}) }, { root: path.join(H, '.dsh-fish-ledger'), why: 'default' })
    assert.equal(R(noRoot, { DSH_HOME: path.join(H, '.dsh') }).why, 'default')
    assert.equal(R(noRoot, { DSH_HOME: '~/.dsh' }).why, 'default')
    assert.deepEqual({ ...R(noRoot, { DSH_HOME: path.join(TMP, 'dsh') }) }, { root: null, why: 'dsh-home' })
    assert.deepEqual({ ...R(noRoot, { DSH_HOME: 'relative' }) }, { root: null, why: 'dsh-home' })
    assert.deepEqual({ ...R(noRoot, { DSH_FISH_HOME: path.join(TMP, 'f') }) }, { root: null, why: 'fish-home' })
    assert.equal(C.DEFAULT_LEDGER_DIR, '.dsh-fish-ledger')
  })

  test('身份没认上（读不到、不对、不是本模块造的）：配置里的根不算，按没配', () => {
    const bad = C.loadIdentity({ file: path.join(TMP, 'missing.json'), env: {} })
    for (const id of [bad, undefined, { ok: true, ledgerRoot: path.join(H, 'forged') }, C2.loadIdentity({ file: writeJson(full()), home: H, env: {} })]) {
      assert.deepEqual({ ...R(id, {}) }, { root: path.join(H, '.dsh-fish-ledger'), why: 'default' })
    }
  })

  test('家目录不是绝对路径：没有缺省根', () => {
    assert.deepEqual({ ...C.ledgerRootOf(noRoot, { env: {}, home: 'rel' }) }, { root: null, why: 'no-home' })
  })
})

// ---------------------------------------------------------------- 示例

describe('示例文件', () => {
  test('example.identity.json 是 schema 2、读得通、桥这边有主人、功能全关', () => {
    const r = C.loadIdentity({ file: path.join(HERE, '..', 'example.identity.json'), home: FAKE_HOME, env: {} })
    assert.equal(r.ok, true, r.problems.join('；'))
    assert.equal(r.schema, 2)
    const v = C.bridgeView(r, NOARGS)
    assert.equal(v.ok, true)
    assert.equal(v.ownerQq, OWNER_QQ)
    assert.deepEqual(Object.keys(v.features), C.BRIDGE_FEATURES.slice())
    assert.ok(Object.values(v.features).every((x) => x === false))
    assert.equal(v.blockBridgeDir, true)
    assert.equal(v.memSyncedUntil, null)
  })
})
