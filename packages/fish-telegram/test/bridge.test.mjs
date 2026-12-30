import { mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// 配对资料放在家目录里，换成临时的再加载
const home = mkdtempSync(join(tmpdir(), 'telegram-home-'))
const before = [process.env.HOME, process.env.USERPROFILE]
process.env.HOME = process.env.USERPROFILE = home
const { apply, bridgeNeed, listen } = await import('../index.mjs')
const { directory } = await import('../account.mjs')
const { createControl } = await import('../settings.mjs')
for (const [i, k] of ['HOME', 'USERPROFILE'].entries()) before[i] === undefined ? delete process.env[k] : process.env[k] = before[i]
test.after(() => rmSync(home, { recursive: true, force: true }))
const shown = mock.method(console, 'warn', () => {})

const BRIDGE = '@mochi-fish/fish-bridge'
/** 假宿主。heard：有没有桥在听；plugins：插件列表 */
function host({ heard = false, plugins = [], profile, bail } = {}) {
  const logs = [], undo = [], on = {}
  let route
  const ctx = {
    logger: { warn: text => logs.push(text) },
    get: k => k === 'loader' ? { entries: () => plugins } : k === 'profileContext' && profile ? { name: profile } : undefined,
    events: { dispatch(type, args) { assert.deepEqual([type, ...args], ['bail', 'mochi-fish/telegram']); return heard ? [() => assert.fail('只数数，不许真的叫')] : [] } },
    bail: bail ?? (() => assert.fail('没配对就不该去接桥')),
    on(type, f) { on[type] = f },
    effect(f) { undo.push(f()) },
    inject: (_, f) => f({ ...ctx, webServer: { register(r) { route = r; return () => {} } } }),
  }
  return {
    ctx, logs, on, undo: () => Promise.all(undo.map(f => f?.())),
    async state() {
      let text
      const req = { method: 'GET', url: '/api/fish-telegram/state', headers: { host: '127.0.0.1:1' } }
      await route.handler(req, { writeHead(code) { assert.equal(code, 200) }, end(x) { text = x } }, { signal: new AbortController().signal, principal: { kind: 'owner' } })
      return JSON.parse(text)
    },
  }
}

test('还没配对就说清要先装桥，设置页给命令，日志里说一次；探测时不碰那条通道', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const h = host({ profile: 'desktop' })
  apply(h.ctx)
  const { paired, bridge } = await h.state()
  assert.equal(paired, false)
  assert.match(bridge.text, /没装 @mochi-fish\/fish-bridge.*0\.2\.12.*0\.3\.0 起/)
  assert.equal(bridge.command, 'dsh plugin --profile desktop add @mochi-fish/fish-bridge')
  assert.deepEqual(h.logs, []) // 桥可能起得晚，先不急着说
  t.mock.timers.tick(5000)
  assert.equal(h.logs.length, 1)
  assert.match(h.logs[0], /^\[fish-telegram\] 没装.*dsh plugin --profile desktop add/)
  assert.deepEqual(shown.mock.calls.at(-1).arguments, h.logs)
  await h.undo()

  const quick = host()
  apply(quick.ctx)
  await quick.undo() // 卸载了就不查了
  t.mock.timers.tick(5000)
  assert.deepEqual(quick.logs, [])
})

test('桥在跑就什么都不说；关着、没跑起来、看不出来，各说各的', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const h = host({ heard: true })
  apply(h.ctx)
  t.mock.timers.tick(5000)
  assert.deepEqual(h.logs, [])
  assert.equal((await h.state()).bridge, undefined)
  await h.undo()
  const need = options => bridgeNeed(host(options).ctx)
  assert.match(need({ plugins: [{ options: { name: BRIDGE, disabled: true } }] }).text, /没有启用/)
  assert.match(need({ plugins: [{ options: { name: BRIDGE } }] }).text, /没有跑起来/)
  assert.match(need({}).command, /--profile <你的 profile> add/)
  assert.equal(bridgeNeed({ get: () => undefined }), undefined)
})

test('桥在跑却没接进来，日志里也说一次', { skip: process.platform === 'win32' && '凭据要当前 Windows 用户的 DPAPI' }, async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  mkdirSync(directory, { recursive: true })
  const file = join(directory, 'account.json')
  writeFileSync(file, JSON.stringify({ token: '10001:' + 'x'.repeat(35), bot: 10001, owner: 10002, offset: 1, username: 'TestBot' }))
  t.after(() => rmSync(file))
  t.mock.method(globalThis, 'fetch', async () => Response.json({ ok: true, result: { id: 10001, is_bot: true, username: 'TestBot' } }))
  const h = host({ heard: true, bail: () => false })
  apply(h.ctx)
  for (let i = 0; i < 50 && (await h.state()).status.phase !== 'bridge-missing'; i++) await new Promise(r => setImmediate(r))
  assert.equal((await h.state()).status.phase, 'bridge-missing')
  t.mock.timers.tick(5000)
  t.mock.timers.tick(5000)
  assert.equal(h.logs.length, 1)
  assert.match(h.logs[0], /在跑.*没有让 Telegram 接进来.*单会话路由/)
  await h.undo()
})

test('旧桥收不了访客，状态里写明', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'telegram-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  for (const receiveGuest of [undefined, () => true]) {
    const controller = new AbortController()
    const seen = []
    await listen({ bot: 10001, owner: 10002, offset: 1 }, async method => {
      if (method === 'getMe') return { id: 10001, is_bot: true }
      controller.abort()
      return []
    }, () => ({ ready: () => true, close() {}, receiveGuest }), controller.signal, dir, s => seen.push(s))
    assert.deepEqual([seen.at(-1).phase, seen.at(-1).guests], ['listening', receiveGuest ? undefined : false])
  }
})

/** 页面自己记东西时，顺带告诉这里面的人 */
const spy = []
/** 把控制台里那一节按这份状态画一遍，返回里面所有的字 */
function page(data) {
  let plugin
  const react = {
    createElement: (type, props, ...children) => typeof type === 'function' ? type({ ...props, children }) : { type, props, children },
    useEffect() {}, useRef: current => ({ current }), useState: v => [v, x => spy.forEach(f => f(x))],
  }
  new Function('window', readFileSync(new URL('../ui/client.js', import.meta.url), 'utf8'))({ __ModuleLoader__: { load({ factory }) { plugin = factory(() => react) } } })
  plugin.apply({ effect: f => f(), slots: { inject: (_, f) => f(), register() {} } })
  const section = globalThis[Symbol.for('mochi-fish.console')].sections.get('telegram')
  section.feed.set(data)
  return JSON.stringify(section.view({}).children.slice(1)) // 头一个是样式表
}

test('设置页：没配对就看得到还要装桥；等主会话时说清怎么补', () => {
  const need = { text: '没装桥，先装。', command: 'dsh plugin --profile web add x' }
  const base = { groups: [], guests: [], status: { phase: 'unpaired' } }
  assert.match(page({ ...base, bridge: need }), /没装桥，先装。.*dsh plugin --profile web add x.*专用机器人/)
  assert.doesNotMatch(page(base), /没装桥/)
  const paired = { ...base, paired: true, paused: false }
  assert.doesNotMatch(page({ ...paired, bridge: need, status: { phase: 'bridge-missing' } }), /没接上桥/) // 不说两遍
  assert.match(page({ ...paired, status: { phase: 'bridge-missing' } }), /没接上桥.*0\.2\.12.*0\.3\.0 起/)
  const waiting = page({ ...paired, status: { phase: 'waiting-for-session' } })
  assert.match(waiting, /装了 dsh-fish.*fishHome/)
  assert.doesNotMatch(waiting, /大肥鱼/)
  assert.match(page({ ...paired, status: { phase: 'listening', guests: false } }), /太旧.*0\.2\.12/)
  assert.doesNotMatch(page({ ...paired, status: { phase: 'listening' } }), /太旧/)
})

test('总览：后来读不到了就说，不拿旧的当现在', () => {
  const data = { groups: [], guests: [], paired: true, paused: false, status: { phase: 'listening' } }
  page(data)
  const { sum } = globalThis[Symbol.for('mochi-fish.console')].sections.get('telegram')
  assert.equal(sum({ data, error: '' }).tone, 'good')
  const { tone, text } = sum({ data, error: '断了' })
  assert.deepEqual([tone, text], ['warn', '刚才没读到新的状态：断了'])
  assert.equal(sum({ data: { ...data, status: { phase: 'poll-stopped' } }, error: '断了' }).tone, 'bad') // 本来就坏着的，不能因为读不到就变轻
})

test('没发成的看得到：几条、最近一次发给谁、是没发出去还是说不准', () => {
  const at = Date.now()
  const data = lastFailure => ({ groups: [{ id: -10003, title: '测试群' }], guests: [10009], paired: true, paused: false, status: { phase: 'listening', sent: 5, failed: lastFailure ? 2 : 0, lastFailure } })
  const { sum } = globalThis[Symbol.for('mochi-fish.console')].sections.get('telegram')
  assert.doesNotMatch(page(data()), /没发成/)
  assert.equal(sum({ data: data(), error: '' }).facts.length, 3)
  assert.match(page(data({ at, chat: '-10003', unsure: false, code: 403, text: '被拒绝了' })), /有 2 条没发成.*发给测试群的没发出去。被拒绝了。/)
  assert.match(page(data({ at, chat: 'owner', unsure: true, text: '断线了' })), /发给你的可能没送到。断线了。/)
  assert.match(page(data({ at, chat: 'private:10009', unsure: false, code: 429, text: '限流' })), /发给访客 10009的没发出去/)
  assert.match(page(data({ at, chat: '-10003:9', unsure: false, code: 403, text: '' })), /发给测试群的没发出去/)
  assert.match(page(data({ at, chat: '', unsure: false, code: 400, text: '' })), /发给没写明的聊天的没发出去。"/)
  assert.deepEqual(sum({ data: data({ at, chat: 'owner', text: '' }), error: '' }).facts.at(-1), ['没发成', 2])
})

test('上一步还没完就走开又回来：再点会说等一等，不会没反应，也不多发一次', async t => {
  page({ groups: [], guests: [], paired: true, paused: false, status: { phase: 'listening' } })
  const said = []
  let [answer, asked] = [undefined, 0]
  t.mock.method(globalThis, 'fetch', () => { asked++; return new Promise(resolve => { answer = resolve }) })
  // 每画一次都是新打开的页，自己记的「正忙」是空的
  const click = () => {
    const find = n => Array.isArray(n) ? n.reduce((hit, x) => hit ?? find(x), undefined) : n?.children && (n.props?.onClick && JSON.stringify(n.children).includes('暂停连接') ? n : find(n.children))
    return find(globalThis[Symbol.for('mochi-fish.console')].sections.get('telegram').view({})).props.onClick()
  }
  const first = click()
  spy.push(v => said.push(v))
  t.after(() => { spy.length = 0 })
  await click()
  assert.deepEqual([asked, said], [1, ['上一步还在执行，请稍后再试。']])
  answer(Response.json({ groups: [], guests: [], paired: true, paused: true, status: { phase: 'paused' } }))
  await first
})

/** 配好对，换上假的 Telegram：queue 里的消息按编号给，没有就挂着等，断开才放手。polls 是此刻有几处在收信 */
function telegram(t, options = {}) {
  mkdirSync(directory, { recursive: true })
  const file = join(directory, 'account.json')
  writeFileSync(file, JSON.stringify({ token: '10001:' + 'x'.repeat(35), bot: 10001, owner: 10002, offset: 1, username: 'TestBot', ...options }))
  t.after(() => { for (const f of ['account.json', 'cursor.json', 'status.json', 'groups.json']) rmSync(join(directory, f), { force: true }) })
  const tg = { queue: [], polls: 0, most: 0, offsets: [], hello: 0, code: undefined }
  t.mock.method(globalThis, 'fetch', async (url, { body, signal }) => {
    if (url.endsWith('/getMe')) { tg.hello++; await tg.slow; return Response.json({ ok: true, result: { id: 10001, is_bot: true, username: 'TestBot' } }) }
    if (url.endsWith('/getChat')) { await tg.chat; return Response.json({ ok: true, result: { id: -20001, type: 'group', title: 'G' } }) }
    if (url.endsWith('/getChatMember')) return Response.json({ ok: true, result: { status: 'member' } })
    assert.ok(url.endsWith('/getUpdates'))
    if (tg.code) return Response.json({ ok: false, error_code: tg.code })
    const { offset } = JSON.parse(body)
    tg.offsets.push(offset)
    tg.most = Math.max(tg.most, ++tg.polls)
    try {
      for (;;) {
        signal.throwIfAborted()
        const result = tg.queue.filter(u => u.update_id >= offset)
        if (result.length) return Response.json({ ok: true, result })
        await new Promise(r => setImmediate(r))
      }
    } finally { tg.polls-- }
  })
  tg.say = (id, text) => tg.queue.push({ update_id: id, message: { message_id: id, chat: { type: 'private', id: 10002 }, from: { id: 10002 }, text } })
  tg.cursor = () => JSON.parse(readFileSync(join(directory, 'cursor.json'), 'utf8')).offset
  return tg
}
/** 一份假桥，和真的一样：接上以后别人接不进来，停了就不再收 */
function fakeBridge(name, log) {
  const b = { got: [], off: false, link: undefined, hold: undefined }
  b.attach = () => {
    if (b.off || b.link) return
    log.push(name + ' 接上')
    return b.link = {
      ready: () => !b.off, gone: () => b.off, receiveGuest: async () => true,
      async receive(text) { if (b.off) return false; b.got.push(text); await b.hold; return true },
      close() { b.link = undefined; log.push(name + ' 放开') },
    }
  }
  return b
}
const until = async (f, what) => { for (let i = 0; i < 2000; i++) { if (await f()) return; await new Promise(r => setImmediate(r)) } assert.fail('没等到：' + what) }
const paired = { skip: process.platform === 'win32' && '凭据要当前 Windows 用户的 DPAPI' }

test('桥换了一份：等手上那条递完、停干净旧的，再接新的；不收两遍，也不漏', paired, async t => {
  const tg = telegram(t), log = []
  const first = fakeBridge('旧桥', log), second = fakeBridge('新桥', log)
  let bridge = first
  const h = host({ heard: true, bail: () => bridge.attach() })
  apply(h.ctx)
  await until(() => tg.polls === 1, '开始收信')
  let release
  first.hold = new Promise(r => { release = r })
  tg.say(1, '第一句')
  await until(() => first.got.length === 1, '旧桥拿到第一句')

  // 第一句还在往旧桥里递，桥就换了，而且喊了两声
  first.off = true
  bridge = second
  h.on['mochi-fish/telegram-ready']()
  h.on['mochi-fish/telegram-ready']()
  tg.say(2, '第二句')
  for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r))
  assert.deepEqual([second.got, tg.polls, log], [[], 0, ['旧桥 接上']]) // 旧的没停干净，新的先不动
  release()
  await until(() => second.got.length === 1, '新桥拿到第二句')
  await until(() => tg.cursor() === 3, '编号记到第二句')
  assert.deepEqual([first.got, second.got], [['第一句'], ['第二句']])
  assert.deepEqual(log.slice(0, 3), ['旧桥 接上', '旧桥 放开', '新桥 接上'])
  assert.equal(tg.most, 1)
  await until(async () => (await h.state()).status.phase === 'listening', '状态')
  await h.undo()
  assert.equal(tg.polls, 0)
})

test('桥关掉以后来的话不丢：不往前记编号，写明没接上桥，桥再打开就接着递', paired, async t => {
  const tg = telegram(t), log = []
  const first = fakeBridge('旧桥', log), second = fakeBridge('新桥', log)
  let bridge = first
  const h = host({ heard: true, bail: () => bridge.attach() })
  apply(h.ctx)
  await until(() => tg.polls === 1, '开始收信')
  first.off = true
  tg.say(1, '桥关着时说的')
  await until(async () => (await h.state()).status.phase === 'bridge-missing', '说没接上桥')
  assert.deepEqual([first.got, tg.polls, log], [[], 0, ['旧桥 接上', '旧桥 放开']])
  bridge = second
  h.on['mochi-fish/telegram-ready']()
  await until(() => second.got.length === 1, '新桥拿到')
  assert.deepEqual(second.got, ['桥关着时说的'])
  await until(() => tg.cursor() === 2, '编号')
  await h.undo()
})

test('还没问到桥、停着、Telegram 不让收、插件卸了：桥喊一声也不另起一处', paired, async t => {
  const tg = telegram(t), log = []
  const ready = h => h.on['mochi-fish/telegram-ready']()
  const quiet = async () => { for (let i = 0; i < 30; i++) await new Promise(r => setImmediate(r)) }
  // 正在连：等会儿问到的就是这份桥，不用重来
  let go
  tg.slow = new Promise(r => { go = r })
  const bridge = fakeBridge('桥', log)
  const h = host({ heard: true, bail: () => bridge.attach() })
  apply(h.ctx)
  await ready(h)
  go()
  await until(() => tg.polls === 1, '开始收信')
  assert.deepEqual([tg.hello, log], [1, ['桥 接上']])
  // 重接到一半插件卸了：不再起新的
  const again = ready(h)
  await h.undo()
  await again
  await quiet()
  assert.deepEqual([tg.polls, log], [0, ['桥 接上', '桥 放开']])

  // 主人正在改选项时桥换了：改完那次就接到新的上，不再多停一回
  log.length = 0
  const control = createControl(listen, () => bridge.attach())
  control.start()
  await until(() => tg.polls === 1, '开始收信')
  const change = control.change('options', { key: 'operations', value: true })
  await control.rebind()
  assert.equal((await change).operations, true)
  await until(() => tg.polls === 1, '又开始收信')
  assert.deepEqual([tg.most, log], [1, ['桥 接上', '桥 放开', '桥 接上']])
  // 这次改的不用重连（加一个群，正在问 Telegram）：改完还停在旧桥上，得补接一次
  await control.close()
  log.length = 0
  const old = fakeBridge('旧桥', log), next = fakeBridge('新桥', log)
  let from = old
  const second = createControl(listen, () => from.attach())
  second.start()
  await until(() => tg.polls === 1, '开始收信')
  let answer
  tg.chat = new Promise(r => { answer = r })
  const add = second.change('add', { target: '-20001' })
  old.off = true
  from = next
  await second.rebind()
  assert.deepEqual(log, ['旧桥 接上'])
  answer()
  assert.deepEqual((await add).groups.map(g => g.id), [-20001])
  await until(() => log.length === 3 && tg.polls === 1, '接到新桥上')
  assert.deepEqual([tg.most, log], [1, ['旧桥 接上', '旧桥 放开', '新桥 接上']])
  await second.close()

  // 别处在收同一个机器人：不去抢
  tg.code = 409
  const busy = host({ heard: true, bail: () => bridge.attach() })
  apply(busy.ctx)
  await until(async () => (await busy.state()).status.phase === 'poll-stopped', '停下')
  const n = tg.hello
  await ready(busy)
  await quiet()
  assert.equal(tg.hello, n)
  await busy.undo()

  // 主人自己停着的照旧停着
  telegram(t, { paused: true })
  const off = host({ heard: true })
  apply(off.ctx)
  await ready(off)
  assert.equal((await off.state()).status.phase, 'paused')
  await off.undo()
})
