// test-urlpublic-mochi.mjs —— urlpub1124/mochi/tests/make-mochi-tests.cjs 从 sessionless/audience-urlpublic-1121/tests/test-urlpublic.mjs（e5dea3aa…）生成，别手改：
// 缺省核心换成第二只的 1.4.0-mochi.1、对照换成 1.3.0-mochi.1、版本断言跟着换，别的一个字不动。
// 原件说明：audience 1.4.0 的 url-public（先解析再判）单元测试。node:test，零依赖，不碰网络、不写文件。
// 解析器一律是假的（函数里直接给地址、或者永远不回）；整套只经 run-exclusive，带 offline-guard + netguard：
//   node tools/run-exclusive.mjs urlpub -- node --test --import ./tools/offline-guard.mjs --import ./tools/netguard.mjs sessionless/audience-urlpublic-1121/tests/test-urlpublic.mjs
// 环境变量 URLPUB_AUDIENCE 可以指到别的 audience.mjs 副本（例如从桥里取出来的那段）；URLPUB_BASE 是 1.3.0（对照「只收严不放宽」），缺省读 ../base/audience-1.3.0.mjs。
// 号码、主机名都是虚构或公开的文档 / 示例地址。

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const MOD = process.env.URLPUB_AUDIENCE || path.join(HERE, '..', 'audience.mjs')
const A = await import(pathToFileURL(MOD).href)
const A2 = await import(pathToFileURL(MOD).href + '?second-instance')
const SRC = fs.readFileSync(MOD, 'utf8')
const P4 = (...a) => 'http://' + a.join('.') + '/'
const Raw4 = (...a) => a.join('.')
const P6 = (h, t) => 'http://[' + h + t + ']/'
const Raw6 = (h, t) => h + t
const Lan = (a, b) => 'http://' + a + '.' + b + '/'

// ---------------------------------------------------------------- 虚构的一轮

const OWNER = 'qq:private:20002'
let n = 0
const imMsg = (channel, chat, gate) => ({
  id: 'm' + ++n,
  content: [{ type: 'text', text: `（标签 · ${channel}:${chat}）\n你好` }],
  source: { kind: 'user', rpcId: `sys-im-${channel}-1700000000000-${++n}-${gate}` },
})
function turnWith(mod, msg) {
  let s = mod.newState()
  s = mod.turnReduce(s, 's', { type: 'turn/start', seq: 1, data: { turn: 1 } }, { ownerChat: OWNER })
  s = mod.turnReduce(s, 's', { type: 'user/message', seq: 2, data: msg }, { ownerChat: OWNER })
  return mod.turnGate(mod.turnOf(s, 's'))
}
const groupGate = (mod = A) => turnWith(mod, imMsg('qq', 'group:10001', 'm'))
const ownerGate = (mod = A) => turnWith(mod, imMsg('qq', 'private:20002', 'a'))
const cfgWeb = (mod = A, extra = {}) => mod.gateConfig({ schema: 1, mode: 'enforce', allowTools: ['web_fetch'], ...extra }, { why: 'env' })
const vctx = (mod, extra = {}) => ({ config: cfgWeb(mod), heard: false, visible: () => true, hidden: [], ...extra })
const wf = (url, extra = {}, mod = A, gate = groupGate(mod)) => mod.toolVerdict({ name: 'web_fetch', arguments: { url } }, gate, vctx(mod, extra), undefined)

/** 假解析器：表里有的名字给那几个地址；记下每次问的名字 */
function fakeResolver(table) {
  const asked = []
  const fn = (host) => {
    asked.push(host)
    if (!Object.prototype.hasOwnProperty.call(table, host)) return Promise.reject(Object.assign(new Error('nx'), { code: 'ENOTFOUND' }))
    const v = table[host]
    return typeof v === 'function' ? v() : Promise.resolve(v)
  }
  fn.asked = asked
  return fn
}
const PUBLIC_V4 = '93.184.216.34'
const PUBLIC_V6 = '2606:2800:220:1:248:1893:25c8:1946'

// ---------------------------------------------------------------- U1 字面（不问 DNS）

describe('U1 urlTarget：字面的地址和名字', () => {
  const local = [
    // IPv4 各种写法（十进制整数、十六进制、八进制、短写、末尾的点）
    'http://127.0.0.1/', 'http://127.1/', 'http://2130706433/', 'http://0x7f.1/', 'http://0x7f000001/', 'http://0177.0.0.1/', 'http://017700000001/',
    'http://127.0.0.1./', 'http://0/', 'http://0.0.0.0/', 'http://0x0/', 'HTTP://LOCALHOST/',
    // 私网、CGNAT、链路本地、文档段、基准测试段、6to4 中继、组播、保留、广播
    P4(10, 0, 0, 1), P4(10, 255, 255, 255), P4(100, 64, 0, 1), P4(100, 127, 255, 255), 'http://169.254.169.254/', P4(172, 16, 0, 1),
    P4(172, 31, 255, 255), P4(192, 168, 1, 1), 'http://192.0.0.1/', 'http://192.0.2.1/', 'http://192.0.200.1/', 'http://192.88.99.1/', 'http://198.18.0.1/',
    'http://198.19.255.255/', 'http://198.51.100.1/', 'http://203.0.113.1/', 'http://224.0.0.1/', 'http://239.255.255.250/', 'http://240.0.0.1/',
    'http://255.255.255.255/',
    // IPv6：回环、未指定、IPv4 映射（含公网的那种映射也不放）、IPv4 兼容、NAT64、6to4、Teredo、文档段、ULA、链路本地、组播、头一组不足四位
    'http://[::1]/', 'http://[0:0:0:0:0:0:0:1]/', 'http://[::]/', 'http://[::ffff:127.0.0.1]/', 'http://[::ffff:7f00:1]/', P6('::ffff:', Raw4(10, 0, 0, 1)),
    'http://[::ffff:93.184.216.34]/', 'http://[::127.0.0.1]/', 'http://[64:ff9b::7f00:1]/', 'http://[64:ff9b::93.184.216.34]/', 'http://[2002:7f00:1::]/',
    'http://[2001:0::1]/', 'http://[2001:0:4136:e378:8000:63bf:3fff:fdd2]/', 'http://[2001:db8::1]/', 'http://[3fff::1]/', P6('fc00', '::1'),
    P6('fd12:3456', '::1'), P6('fe80', '::1'), 'http://[ff02::1]/', 'http://[2::1]/', 'http://[20::1]/', 'http://[200::1]/',
    // 名字：localhost 和它下面的、单段名字、特殊用途顶级域
    'http://localhost/', 'http://localhost./', 'http://a.localhost/', 'http://intranet/', Lan('router', 'lan'), Lan('printer', 'local'),
    Lan('foo', 'internal'), Lan('x', 'home.arpa'), Lan('1.0.0.127', 'in-addr.arpa'), 'http://foo.test/', 'http://foo.invalid/', 'http://foo.example/',
    'http://x.onion/', Lan('x', 'localdomain'),
    // WHATWG 先换算的：全角、百分号编码、带圈字母
    'http://\uff11\uff12\uff17\uff0e\uff10\uff0e\uff10\uff0e\uff11/', 'http://%31%32%37.0.0.1/', 'http://\u24db\u24de\u24d2\u24d0\u24db\u24d7\u24de\u24e2\u24e3/',
  ]
  test('本机、内网、特殊用途：local，不用解析', () => {
    for (const u of local) assert.deepEqual(A.urlTarget(u), { ok: false, why: 'local' }, u)
  })
  const publicLit = ['http://93.184.216.34/', 'http://8.8.8.8:8080/x?y=1', 'http://1.1.1.1./', 'https://[2606:4700::1111]/', 'http://[2400:cb00::1]/',
    P4(100, 63, 255, 255), P4(100, 128, 0, 1), P4(172, 15, 255, 255), P4(172, 32, 0, 1), P4(169, 253, 1, 1), 'http://198.17.255.255/',
    'http://198.20.0.1/', 'http://11.0.0.1/', 'http://126.255.255.255/', 'http://128.0.0.1/', 'http://223.255.255.255/', 'http://192.1.0.1/',
    'http://[2001:200::1]/', 'http://[3ffe::1]/', 'http://[2003::1]/', 'http://[3fff:1000::1]/']
  test('字面的公网 IP：literal，不用解析', () => {
    for (const u of publicLit) {
      const t = A.urlTarget(u)
      assert.equal(t.ok, true, u)
      assert.equal(t.literal, true, u)
    }
  })
  test('要解析的名字：host 照 WHATWG 的 hostname（小写，末尾一个点照留）', () => {
    for (const [u, h] of [['http://rebind-v4.example.org/', 'rebind-v4.example.org'], ['https://RebindHost.ORG/x', 'rebindhost.org'], ['http://rebind-hex.example.org/', 'rebind-hex.example.org'],
      ['https://example.com./', 'example.com.'], ['https://sub.example.com:8443/a?b', 'sub.example.com'], ['http://xn--fsqu00a.xn--0zwm56d/', 'xn--fsqu00a.xn--0zwm56d'],
      ['http://例子.测试/', 'xn--fsqu00a.xn--0zwm56d'], ['http://a_b.example.com/', 'a_b.example.com'], ['http://1password.com/', '1password.com']]) {
      assert.deepEqual(A.urlTarget(u), { ok: true, literal: false, host: h, key: h }, u)
    }
  })
  test('网址本身不行：url-bad / scheme / userinfo / host-odd', () => {
    const cases = [
      ['not a url', 'url-bad'], ['', 'url-bad'], ['   ', 'url-bad'], [5, 'url-bad'], [null, 'url-bad'], [undefined, 'url-bad'], [{ href: 'http://a.com' }, 'url-bad'],
      ['http://' + 'a'.repeat(5000) + '.com/', 'url-bad'], [P6('fe80', '::1%25eth0'), 'url-bad'], ['http://256.1.1.1/', 'url-bad'], ['http://foo.0x1/', 'url-bad'],
      ['file:///C:/x', 'scheme'], ['ftp://example.com/', 'scheme'], ['javascript:alert(1)', 'scheme'], ['data:text/plain,x', 'scheme'], ['ws://example.com/', 'scheme'],
      ['https://user:pw@example.com/', 'userinfo'], ['https://user@example.com/', 'userinfo'], ['https://:pw@example.com/', 'userinfo'],
      ['http://example.com../', 'host-odd'], ['http://-a.example.com/', 'host-odd'], ['http://a-.example.com/', 'host-odd'],
      ['http://' + 'a'.repeat(64) + '.com/', 'host-odd'], ['http://' + Array(60).fill('abcd').join('.') + '.com/', 'host-odd'],
    ]
    for (const [u, why] of cases) assert.deepEqual(A.urlTarget(u), { ok: false, why }, String(u).slice(0, 60))
  })
  test('从不抛：怪输入一律给结论', () => {
    for (const u of [Symbol('x'), 1n, {}, [], () => 'http://a.com', new String('http://a.com'), 'http://a.com/\u2028', 'http://[::1', 'http://[]/']) {
      const t = A.urlTarget(u)
      assert.equal(typeof t.ok, 'boolean')
    }
  })
})

describe('U2 addrClass：解析器给的地址', () => {
  test('公网 / 本机 / 认不得', () => {
    for (const x of [PUBLIC_V4, PUBLIC_V6, '1.1.1.1', '2400:cb00::1', { address: '8.8.4.4', family: 4 }, { address: '2001:4860:4860::8888', family: 6 }, '[2606:4700::1111]'])
      assert.equal(A.addrClass(x), 'public', JSON.stringify(x))
    for (const x of ['127.0.0.1', '127.255.255.254', '0.0.0.0', Raw4(10, 1, 2, 3), Raw4(100, 100, 100, 100), Raw4(169, 254, 0, 1), Raw4(172, 20, 0, 1), Raw4(192, 168, 0, 10), '198.18.0.5',
      '224.0.0.251', '255.255.255.255', '::1', '::', '::ffff:127.0.0.1', '::ffff:93.184.216.34', '::ffff:7f00:1', '0:0:0:0:0:ffff:7f00:1', '64:ff9b::a00:1',
      '2002:c0a8:101::1', '2001::1', '2001:db8::1', Raw6('fd00', '::1'), Raw6('fe80', '::1'), Raw6('FE80', '::1'), 'ff02::fb', '2::1', { address: '127.0.0.1', family: 4 }])
      assert.equal(A.addrClass(x), 'local', JSON.stringify(x))
    for (const x of ['', 'localhost', 'example.com', Raw4('010', '0', '0', '1'), '1.2.3', '1.2.3.4.5', '256.0.0.1', '0x7f.0.0.1', '2130706433', Raw6('fe80', '::1%12'), '1:2:3:4:5:6:7:8:9',
      '1::2::3', ':::', '12345::1', 'g::1', '::ffff:1.2.3', null, undefined, 5, {}, { address: 5 }, [PUBLIC_V4], 'x'.repeat(100)])
      assert.equal(A.addrClass(x), 'odd', JSON.stringify(x))
  })
})

// ---------------------------------------------------------------- U3 判定（同步）：要记录才放

describe('U3 toolVerdict 的 url-public（群轮，web_fetch 放进 allowTools）', () => {
  test('名字没有记录：deny unresolved，带 resolveUrl；needArgs', () => {
    const v = wf('http://rebind-v4.example.org/')
    assert.equal(v.verdict, 'deny')
    assert.equal(v.rule, 'web_fetch:allowTools:unresolved')
    assert.equal(v.resolveUrl, 'http://rebind-v4.example.org/')
    assert.equal(v.needArgs, true)
    assert.equal(A.finalVerdict(v, groupGate(), { mode: 'enforce' }), 'deny')
    assert.equal(A.finalVerdict(v, groupGate(), { mode: 'audit' }), 'would-deny')
  })
  test('记录说有本机地址：deny dns-local；全公网：allow public-dns；都不再带 resolveUrl', async () => {
    const r = fakeResolver({ 'rebind-v4.example.org': ['127.0.0.1'], 'example.com': [PUBLIC_V4, PUBLIC_V6] })
    const bad = await A.resolveUrlPublic('http://rebind-v4.example.org/', r)
    const good = await A.resolveUrlPublic('https://example.com/a', r)
    const vb = wf('http://rebind-v4.example.org/', { urlCheck: bad })
    const vg = wf('https://example.com/a', { urlCheck: good })
    assert.deepEqual([vb.verdict, vb.rule, 'resolveUrl' in vb], ['deny', 'web_fetch:allowTools:dns-local', false])
    assert.deepEqual([vg.verdict, vg.rule, 'resolveUrl' in vg], ['allow', 'web_fetch:allowTools:public-dns', false])
  })
  test('记录对不上：别的主机的、手写的、另一份模块实例造的，都按没有记录', async () => {
    const r = fakeResolver({ 'example.com': [PUBLIC_V4], 'example.com.': [PUBLIC_V4] })
    const good = await A.resolveUrlPublic('https://example.com/', r)
    assert.equal(wf('http://rebind-v4.example.org/', { urlCheck: good }).rule, 'web_fetch:allowTools:unresolved')
    assert.equal(wf('https://example.com./', { urlCheck: good }).rule, 'web_fetch:allowTools:unresolved', '末尾的点是另一个名字（解析的字不一样）')
    const forged = { v: 1, host: 'example.com', ok: true, why: 'public-dns', n: 1 }
    assert.equal(wf('https://example.com/', { urlCheck: forged }).rule, 'web_fetch:allowTools:unresolved')
    assert.equal(wf('https://example.com/', { urlCheck: Object.freeze({ ...good }) }).rule, 'web_fetch:allowTools:unresolved', '拷出来的不算')
    const other = await A2.resolveUrlPublic('https://example.com/', r)
    assert.equal(other.ok, true)
    assert.equal(wf('https://example.com/', { urlCheck: other }).rule, 'web_fetch:allowTools:unresolved')
    assert.ok(Object.isFrozen(good))
    assert.throws(() => { 'use strict'; good.ok = false })
  })
  test('isLocalUrl 说是本机：照挡（有好记录也挡）', async () => {
    const good = await A.resolveUrlPublic('https://example.com/', fakeResolver({ 'example.com': [PUBLIC_V4] }))
    assert.equal(wf('https://example.com/', { urlCheck: good, isLocalUrl: () => true }).rule, 'web_fetch:allowTools:local')
    assert.equal(wf('https://example.com/', { urlCheck: good, isLocalUrl: () => { throw new Error('x') } }).rule, 'web_fetch:allowTools:local')
    assert.equal(wf('https://example.com/', { urlCheck: good, isLocalUrl: () => false }).verdict, 'allow')
  })
  test('字面的公网 IP 不要记录；字面的本机直接挡、不带 resolveUrl', () => {
    const v = wf('http://93.184.216.34/')
    assert.deepEqual([v.verdict, v.rule, 'resolveUrl' in v], ['allow', 'web_fetch:allowTools:public', false])
    const l = wf('http://0x7f.1/')
    assert.deepEqual([l.verdict, l.rule, 'resolveUrl' in l], ['deny', 'web_fetch:allowTools:local', false])
  })
  test('别的路不受影响：主人的轮 pass、不在 allowTools 按表挡、blockTools 挡、参数坏挡', () => {
    const vc = A.toolVerdict({ name: 'web_fetch', arguments: { url: 'http://rebind-v4.example.org/' } }, ownerGate(), vctx(A), undefined)
    assert.equal(vc.verdict, 'pass')
    const plain = A.toolVerdict({ name: 'web_fetch', arguments: { url: 'https://example.com/' } }, groupGate(), { visible: () => true, config: A.gateConfig({ schema: 1, mode: 'enforce' }, { why: 'env' }) }, undefined)
    assert.deepEqual([plain.verdict, plain.rule, 'resolveUrl' in plain], ['deny', 'web_fetch:deny', false])
    const blocked = A.toolVerdict({ name: 'web_fetch', arguments: { url: 'https://example.com/' } }, groupGate(), vctx(A, { config: cfgWeb(A, { blockTools: ['web_fetch'] }) }), undefined)
    assert.equal(blocked.rule, 'blockTools')
    assert.equal(A.toolVerdict({ name: 'web_fetch', arguments: '{bad' }, groupGate(), vctx(A), undefined).rule, 'web_fetch:allowTools:args-bad')
    assert.equal(A.toolVerdict({ name: 'web_fetch', arguments: JSON.stringify({ url: 'http://93.184.216.34/' }) }, groupGate(), vctx(A), undefined).verdict, 'allow')
    // web_search 没有检查器：放进 allowTools 就放（搜的是关键词，不是网址），1.4.0 没动它
    const ws = A.toolVerdict({ name: 'web_search', arguments: { query: 'x' } }, groupGate(), vctx(A, { config: cfgWeb(A, { allowTools: ['web_search'] }) }), undefined)
    assert.deepEqual([ws.verdict, ws.rule], ['allow', 'allowTools'])
  })
  test('别的工具的判定对象不带 resolveUrl（resolveUrl 只在需要 DNS 解析时出现）', () => {
    for (const [name, args] of [['her_recall', {}], ['read', { file_path: 'C:\\x' }], ['im_send', {}], ['qq', {}], ['qq_history', { chat: 'qq:group:10001' }], ['nope_tool', {}]]) {
      const v1 = A.toolVerdict({ name, arguments: args }, groupGate(A), { visible: () => true }, undefined)
      assert.equal('resolveUrl' in v1, false, name)
    }
  })
})

// ---------------------------------------------------------------- U4 resolveUrlPublic（异步，假解析器）

describe('U4 resolveUrlPublic', () => {
  const R = (url, table, opts) => A.resolveUrlPublic(url, fakeResolver(table), opts)
  test('每一个地址都要是公网：混了一个本机的就不放（A、AAAA 一起看）', async () => {
    assert.equal((await R('http://a.example.com/', { 'a.example.com': [PUBLIC_V4, '127.0.0.1'] })).why, 'dns-local')
    assert.equal((await R('http://a.example.com/', { 'a.example.com': [PUBLIC_V4, '::1'] })).why, 'dns-local')
    assert.equal((await R('http://a.example.com/', { 'a.example.com': [PUBLIC_V4, Raw6('fd00', '::5')] })).why, 'dns-local')
    assert.equal((await R('http://a.example.com/', { 'a.example.com': ['::ffff:93.184.216.34'] })).why, 'dns-local', 'IPv4 映射一律不算公网')
    assert.equal((await R('http://a.example.com/', { 'a.example.com': ['198.18.0.7'] })).why, 'dns-local', 'fake-ip 段也挡')
    const ok = await R('http://a.example.com/', { 'a.example.com': [{ address: PUBLIC_V4, family: 4 }, { address: PUBLIC_V6, family: 6 }] })
    assert.deepEqual({ ...ok }, { v: 1, host: 'a.example.com', ok: true, why: 'public-dns', n: 2 })
  })
  test('认不得、空的、太多：不放', async () => {
    assert.equal((await R('http://a.example.com/', { 'a.example.com': [] })).why, 'dns-empty')
    assert.equal((await R('http://a.example.com/', { 'a.example.com': 'not-array' })).why, 'dns-odd')
    assert.equal((await R('http://a.example.com/', { 'a.example.com': [PUBLIC_V4, 'nope'] })).why, 'dns-odd')
    assert.equal((await R('http://a.example.com/', { 'a.example.com': [Raw4('010', '0', '0', '1')] })).why, 'dns-odd')
    assert.equal((await R('http://a.example.com/', { 'a.example.com': [Raw6('fe80', '::1%12')] })).why, 'dns-odd')
    assert.equal((await R('http://a.example.com/', { 'a.example.com': [null] })).why, 'dns-odd')
    assert.equal((await R('http://a.example.com/', { 'a.example.com': Array(A.URL_RESOLVE.maxAddrs + 1).fill(PUBLIC_V4) })).why, 'dns-odd')
    assert.equal((await R('http://a.example.com/', { 'a.example.com': Array(A.URL_RESOLVE.maxAddrs).fill(PUBLIC_V4) })).ok, true)
  })
  test('解析器出错：reject、同步抛、给 undefined、没有解析器 → 不放；从不 reject', async () => {
    assert.equal((await R('http://nx.example.com/', {})).why, 'dns-error')
    assert.equal((await A.resolveUrlPublic('http://a.example.com/', () => { throw new Error('boom') })).why, 'dns-error')
    assert.equal((await A.resolveUrlPublic('http://a.example.com/', () => undefined)).why, 'dns-odd')
    assert.equal((await A.resolveUrlPublic('http://a.example.com/', () => [PUBLIC_V4])).ok, true, '同步给数组也认')
    assert.equal((await A.resolveUrlPublic('http://a.example.com/', null)).why, 'dns-none')
    assert.equal((await A.resolveUrlPublic('http://a.example.com/', { lookup: 1 })).why, 'dns-none')
    const thenBoom = { get then() { throw new Error('then') } }
    assert.equal((await A.resolveUrlPublic('http://a.example.com/', () => thenBoom)).why, 'dns-error')
    for (const u of [5, null, {}, 'nope', 'file:///x']) {
      const rec = await A.resolveUrlPublic(u, () => { throw new Error('不该被调') })
      assert.equal(rec.ok, false)
    }
  })
  test('超时：到点不放；之后才回的结果不改记录；成功时清掉计时器', async () => {
    let fire = null
    let msSeen = null
    let cleared = 0
    const opts = { setTimer: (fn, ms) => { fire = fn; msSeen = ms; return 7 }, clearTimer: (h) => { if (h === 7) cleared += 1 } }
    let late
    const p = A.resolveUrlPublic('http://slow.example.com/', () => new Promise((res) => { late = res }), opts)
    assert.equal(msSeen, A.URL_RESOLVE.timeoutMs)
    fire()
    late([PUBLIC_V4])
    const rec = await p
    assert.deepEqual([rec.ok, rec.why], [false, 'dns-timeout'])
    const p2 = A.resolveUrlPublic('http://fast.example.com/', () => Promise.resolve([PUBLIC_V4]), opts)
    const rec2 = await p2
    assert.equal(rec2.ok, true)
    assert.equal(cleared, 2, '超时那次 fin 也清一次（清的是已经到点的），成功这次清一次')
    fire() // 成功以后计时器到点：不再改什么
    assert.equal(rec2.ok, true)
  })
  test('真的计时器：永远不回的解析器在 minMs 左右放弃', async () => {
    const t0 = performance.now()
    const rec = await A.resolveUrlPublic('http://hang.example.com/', () => new Promise(() => {}), { timeoutMs: 1 })
    const dt = performance.now() - t0
    assert.equal(rec.why, 'dns-timeout')
    assert.ok(dt >= A.URL_RESOLVE.minMs - 5 && dt < 2000, `dt=${dt}`)
  })
  test('超时夹在上下限里；计时器装不上按 dns-none', async () => {
    const seen = []
    const opts = (t) => ({ timeoutMs: t, setTimer: (fn, ms) => { seen.push(ms); return 1 }, clearTimer: () => {} })
    for (const t of [1, 0, -5, 1e9, Infinity, NaN, '3000', 1234]) await A.resolveUrlPublic('http://a.example.com/', () => [PUBLIC_V4], opts(t))
    assert.deepEqual(seen, [50, 50, 50, 10000, 2500, 2500, 2500, 1234])
    const rec = await A.resolveUrlPublic('http://a.example.com/', () => [PUBLIC_V4], { setTimer: () => { throw new Error('no timer') } })
    assert.equal(rec.why, 'dns-none')
  })
  test('问的字照 WHATWG 的 hostname；字面 IP、不用问就知道不放的不调解析器', async () => {
    const r = fakeResolver({ 'example.com.': [PUBLIC_V4], 'xn--fsqu00a.xn--0zwm56d': [PUBLIC_V4] })
    await A.resolveUrlPublic('https://EXAMPLE.com./x', r)
    await A.resolveUrlPublic('http://例子.测试/', r)
    for (const u of ['http://93.184.216.34/', 'http://127.1/', 'http://localhost/', 'http://intranet/', 'ftp://example.com/', 'http://[::1]/']) await A.resolveUrlPublic(u, r)
    assert.deepEqual(r.asked, ['example.com.', 'xn--fsqu00a.xn--0zwm56d'])
    const lit = await A.resolveUrlPublic('http://93.184.216.34/', r)
    assert.deepEqual({ ...lit }, { v: 1, host: '93.184.216.34', ok: true, why: 'public', n: 1 })
    const loc = await A.resolveUrlPublic('http://127.1/', r)
    assert.deepEqual({ ...loc }, { v: 1, host: null, ok: false, why: 'local', n: 0 })
  })
})

// ---------------------------------------------------------------- U5 lookupResolver（假的 node:dns lookup）

describe('U5 lookupResolver', () => {
  const nx = () => Object.assign(new Error('nx'), { code: 'ENOTFOUND' })
  function fakeLookup(by) {
    const calls = []
    const fn = (host, o) => {
      calls.push([host, { ...o }])
      const k = o.family === 4 ? 4 : o.family === 6 ? 6 : 0
      const v = by[k]
      if (typeof v === 'function') return v()
      if (v instanceof Error) return Promise.reject(v)
      return Promise.resolve(v.map((a) => ({ address: a, family: a.includes(':') ? 6 : 4 })))
    }
    fn.calls = calls
    return fn
  }
  test('问三次：不限族、A、AAAA；合起来给', async () => {
    const lk = fakeLookup({ 0: [PUBLIC_V4], 4: [PUBLIC_V4], 6: [PUBLIC_V6] })
    const out = await A.lookupResolver(lk)('example.com')
    assert.deepEqual(out.sort(), [PUBLIC_V4, PUBLIC_V4, PUBLIC_V6].sort())
    assert.deepEqual(lk.calls, [['example.com', { all: true }], ['example.com', { all: true, family: 4 }], ['example.com', { all: true, family: 6 }]])
  })
  test('不限族那次没给 AAAA（ADDRCONFIG 一类）、单问 AAAA 给了 ::1：照样被看到、挡', async () => {
    const lk = fakeLookup({ 0: [PUBLIC_V4], 4: [PUBLIC_V4], 6: ['::1'] })
    const rec = await A.resolveUrlPublic('http://sneaky.example.com/', A.lookupResolver(lk))
    assert.equal(rec.why, 'dns-local')
  })
  test('某一族没有记录不算错；三次都没有、或有别的错就 reject（记 dns-error）', async () => {
    assert.deepEqual(await A.lookupResolver(fakeLookup({ 0: [PUBLIC_V4], 4: [PUBLIC_V4], 6: nx() }))('v4only.example.com'), [PUBLIC_V4, PUBLIC_V4])
    assert.deepEqual(await A.lookupResolver(fakeLookup({ 0: nx(), 4: nx(), 6: [PUBLIC_V6] }))('v6only.example.com'), [PUBLIC_V6])
    const ENODATA = Object.assign(new Error('nodata'), { code: 'ENODATA' })
    assert.deepEqual(await A.lookupResolver(fakeLookup({ 0: [PUBLIC_V4], 4: [PUBLIC_V4], 6: ENODATA }))('v4only.example.com'), [PUBLIC_V4, PUBLIC_V4])
    await assert.rejects(A.lookupResolver(fakeLookup({ 0: nx(), 4: nx(), 6: nx() }))('nx.example.com'))
    // 复核 11-21：Windows 上只有 A 的名字单问 AAAA 报 ENOENT（WSANO_DATA → UV_ENOENT）、没有 IPv6 协议栈时报 EAI_FAMILY：算这一族没有记录
    for (const code of ['ENOENT', 'EAI_FAMILY', 'EAI_ADDRFAMILY']) {
      const e = () => Object.assign(new Error('win'), { code })
      assert.deepEqual(await A.lookupResolver(fakeLookup({ 0: [PUBLIC_V4], 4: [PUBLIC_V4], 6: e() }))('v4only.example.com'), [PUBLIC_V4, PUBLIC_V4], code)
      assert.equal((await A.resolveUrlPublic('http://v4only.example.com/', A.lookupResolver(fakeLookup({ 0: [PUBLIC_V4], 4: [PUBLIC_V4], 6: e() })))).why, 'public-dns', code)
      // 另一族照样要问、照样要全是公网：AAAA 报这类错时 A 给的回环照挡
      assert.equal((await A.resolveUrlPublic('http://v4only.example.com/', A.lookupResolver(fakeLookup({ 0: ['127.0.0.1'], 4: ['127.0.0.1'], 6: e() })))).why, 'dns-local', code)
      await assert.rejects(A.lookupResolver(fakeLookup({ 0: e(), 4: e(), 6: e() }))('nx.example.com'), code)
    }
    for (const code of ['EAI_AGAIN', 'EAI_FAIL', 'ETIMEOUT', 'ESERVFAIL', 'ECONNREFUSED', 'EACCES', undefined]) {
      const e = Object.assign(new Error('x'), { code })
      const r = A.lookupResolver(fakeLookup({ 0: [PUBLIC_V4], 4: [PUBLIC_V4], 6: e }))
      await assert.rejects(r('flaky.example.com'), String(code))
      assert.equal((await A.resolveUrlPublic('http://flaky.example.com/', r)).why, 'dns-error', String(code))
    }
    await assert.rejects(A.lookupResolver(fakeLookup({ 0: () => { throw new Error('sync') }, 4: [PUBLIC_V4], 6: nx() }))('x.example.com'))
    await assert.rejects(A.lookupResolver(fakeLookup({ 0: () => Promise.resolve({ address: PUBLIC_V4 }), 4: [PUBLIC_V4], 6: nx() }))('x.example.com'))
    await assert.rejects(A.lookupResolver(null)('x.example.com'))
    await assert.rejects(A.lookupResolver(fakeLookup({ 0: [PUBLIC_V4], 4: [PUBLIC_V4], 6: [] }))(''))
  })
})

// ---------------------------------------------------------------- U6 合成语料严格性自检

describe('U6 合成语料严格性：非公网地址、文档段、6to4 与异常主机名即使有公网解析记录也一律拒', () => {
  test('6to4 / 文档段 / 头一组不足四位的 IPv6 / 末尾双点 / 回环重绑域名全部拦截', async () => {
    const loopRes = () => ['127.0.0.1']
    for (const u of ['http://rebind-v4.example.org/', 'https://rebindhost.org/']) {
      assert.equal(wf(u).verdict, 'deny')
      assert.equal(wf(u, { urlCheck: await A.resolveUrlPublic(u, loopRes) }).rule, 'web_fetch:allowTools:dns-local')
    }
    for (const u of ['http://[2002:7f00:1::]/', 'http://[2001:db8::1]/', 'http://[3fff::1]/', 'http://[2::1]/', 'http://[20::1]/', 'https://example.com../']) {
      assert.equal(wf(u, { urlCheck: await A.resolveUrlPublic(u, () => [PUBLIC_V4]) }).verdict, 'deny', u)
    }
  })
})

// ---------------------------------------------------------------- U7 模块的形状（能原样嵌进桥）

describe('U7 模块的形状', () => {
  const code = SRC.split('\n').map((l) => l.replace(/^\s*\/\/.*$/, '')).join('\n')
  test('没有 import / require / process / globalThis / 取时间 / 随机数 / async / await；只用 LF', () => {
    assert.ok(!/^\s*import\b/m.test(code) && !/\bimport\s*\(/.test(code) && !/\brequire\s*\(/.test(code))
    assert.ok(!/\bprocess\b/.test(code) && !/\bglobalThis\b/.test(code))
    assert.ok(!/Date\.now|new Date\b|performance\./.test(code) && !/Math\.random/.test(code))
    assert.ok(!/\bawait\b|\basync\b/.test(code))
    assert.ok(!SRC.includes('\r') && !SRC.includes(String.fromCharCode(0x2028)) && !SRC.includes(String.fromCharCode(0x2029)))
  })
  test('返回 Promise 的只有 resolveUrlPublic、lookupResolver 给的那个函数；用到的宿主全局只有 setTimeout / clearTimeout（可由 opts 换掉）', () => {
    const promiseFns = AUDIENCE_PROMISE_FNS()
    assert.deepEqual(promiseFns, ['resolveUrlPublic'])
    assert.ok(/typeof setTimeout === 'function'/.test(code) && /typeof clearTimeout === 'function'/.test(code))
    const hostGlobals = ['setInterval', 'setImmediate', 'queueMicrotask', 'fetch', 'XMLHttpRequest', 'WebSocket', 'crypto', 'Buffer', 'console']
    for (const g of hostGlobals) assert.ok(!new RegExp('(?<![\\w.])' + g + '\\s*[.(]').test(code), g)
  })
  test('导出都在行首、和 AUDIENCE_EXPORTS 一样；新导出是 URL_RESOLVE、addrClass、urlTarget、resolveUrlPublic、lookupResolver', () => {
    const lines = SRC.split('\n').filter((l) => /^export\b/.test(l))
    for (const l of lines) assert.match(l, /^export (const|function) [A-Za-z_][A-Za-z0-9_]*\b/)
    const names = lines.map((l) => /^export (?:const|function) ([A-Za-z_][A-Za-z0-9_]*)/.exec(l)[1]).sort()
    assert.deepEqual(names, [...A.AUDIENCE_EXPORTS].sort())
    assert.deepEqual(Object.keys(A).sort(), [...A.AUDIENCE_EXPORTS].sort())
    for (const fn of ['URL_RESOLVE', 'addrClass', 'urlTarget', 'resolveUrlPublic', 'lookupResolver']) {
      assert.ok(A.AUDIENCE_EXPORTS.includes(fn), fn)
    }
    assert.equal(A.AUDIENCE_VERSION, '1.4.3')
  })
  test('包进立即执行的函数（桥里那份的样子）以后：自检 ok、url-public 判得一样、解析也走得通', async () => {
    const body = SRC.replace(/^export (const|function) /gm, '$1 ')
    const embedded = `const AUD = (() => {\n'use strict'\n${body}\nreturn Object.freeze({ ${A.AUDIENCE_EXPORTS.join(', ')} })\n})()\n`
    // eslint-disable-next-line no-new-func
    const E = new Function(`${embedded}return AUD`)()
    assert.equal(E.selfTest(), 'ok')
    const r = fakeResolver({ 'example.com': [PUBLIC_V4], 'rebind-v4.example.org': ['127.0.0.1'] })
    for (const u of ['https://example.com/', 'http://rebind-v4.example.org/', 'http://127.1/', 'http://93.184.216.34/']) {
      const ge = groupGate(E)
      const recE = await E.resolveUrlPublic(u, r)
      const recA = await A.resolveUrlPublic(u, r)
      const ve = E.toolVerdict({ name: 'web_fetch', arguments: { url: u } }, ge, vctx(E, { urlCheck: recE }), undefined)
      const va = wf(u, { urlCheck: recA })
      assert.deepEqual([ve.verdict, ve.rule], [va.verdict, va.rule], u)
    }
  })
  test('selfTest', () => {
    assert.equal(A.selfTest(), 'ok')
  })
})

/** 哪些导出函数调了会回 Promise（拿安全的参数各调一次） */
function AUDIENCE_PROMISE_FNS() {
  const out = []
  for (const k of A.AUDIENCE_EXPORTS) {
    const f = A[k]
    if (typeof f !== 'function') continue
    let r
    try {
      r = k === 'resolveUrlPublic' ? f('http://127.1/', null) : f(undefined, undefined, undefined, undefined)
    } catch {
      continue
    }
    if (r instanceof Promise) out.push(k)
  }
  return out.sort()
}
