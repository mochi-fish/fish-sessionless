// 审批面板的测试，不带参数跑（node --test 会找到它）。不开浏览器、不连网。
//
// 一、面板本身（总是跑）：在 vm 里载入 ../../ui/client.js，给它一个只有几个 hook 的小 React、假的 slots 和假的 fetch，
//     看它挂不挂标签、主人怎么称呼、按钮发出去的请求对不对。
// 二、接上桥（有桥才跑）：起 server.mjs（桥的拷贝 + 预览宿主），走真的 HTTP，看 /state、/mode、/act 的形状和鉴权。
//     桥从环境变量 FISH_BRIDGE_FILE 或 ../../dist/fish-bridge.mjs 来；都没有就跳过这一半。
//     身份配置是 server.mjs 现写的那份（@mochi-fish/config 0.2.0：owner.displayName「兔」、bridge.ownerLabel.fullName「兔兔」）。
//     桥 import @mochi-fish/*：仓库里从兄弟目录 packages/ 找，别处跑设 FISH_DEPS_DIR；解析不到也跳过这一半。
import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadConfigPkg } from '../../tools/_lib/deps.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const PKG = join(HERE, '..', '..')
const CLIENT_FILE = join(PKG, 'ui', 'client.js')
const CLIENT = readFileSync(CLIENT_FILE, 'utf8')
const PKG_JSON = join(PKG, 'package.json')
const PKG_NAME = existsSync(PKG_JSON) ? JSON.parse(readFileSync(PKG_JSON, 'utf8')).name : '@mochi-fish/fish-bridge'
const API = '/api/fish-bridge/teach'

// ---------------- 一个够用的小 React：函数组件、useState / useRef / useCallback / useEffect ----------------
const makeReact = () => {
  const Fragment = Symbol('Fragment')
  let frame = null
  let dirty = false
  const effects = []
  const same = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => Object.is(x, b[i]))
  const use = () => { if (!frame) throw new Error('hook 只能在渲染时用'); return frame }
  const React = {
    Fragment,
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat(Infinity) }),
    useState (init) {
      const f = use(); const i = f.i++
      if (!(i in f.hooks)) f.hooks[i] = { v: typeof init === 'function' ? init() : init }
      const s = f.hooks[i]
      return [s.v, (nv) => { s.v = typeof nv === 'function' ? nv(s.v) : nv; dirty = true }]
    },
    useRef (init) { const f = use(); const i = f.i++; if (!(i in f.hooks)) f.hooks[i] = { current: init }; return f.hooks[i] },
    useCallback (fn, deps) {
      const f = use(); const i = f.i++; const s = f.hooks[i]
      if (s && same(s.deps, deps)) return s.fn
      f.hooks[i] = { fn, deps }
      return fn
    },
    useEffect (fn, deps) {
      const f = use(); const i = f.i++
      const s = f.hooks[i] ?? (f.hooks[i] = { first: true, deps: null, cleanup: null })
      if (s.first || !deps || !same(s.deps, deps)) {
        s.first = false; s.deps = deps
        effects.push(() => { if (typeof s.cleanup === 'function') s.cleanup(); const c = fn(); s.cleanup = typeof c === 'function' ? c : null })
      }
    },
  }
  const cleanupFrame = (fr) => { for (const h of fr.hooks) if (h && typeof h.cleanup === 'function') { h.cleanup(); h.cleanup = null } }
  class Root {
    constructor (el) { this.el = el; this.frames = new Map(); this.tree = null }
    render () {
      const seen = new Set()
      const walk = (node, path) => {
        if (node === null || node === undefined || typeof node === 'boolean') return null
        if (typeof node === 'string' || typeof node === 'number') return String(node)
        if (Array.isArray(node)) return node.map((c, i) => walk(c, `${path}[${c?.props?.key ?? i}]`))
        if (node.type === Fragment) return node.children.map((c, i) => walk(c, `${path}.f[${c?.props?.key ?? i}]`))
        if (typeof node.type === 'function') {
          const key = `${path}/${node.type.name}`
          seen.add(key)
          let fr = this.frames.get(key)
          if (!fr) { fr = { hooks: [] }; this.frames.set(key, fr) }
          fr.i = 0
          const prev = frame; frame = fr
          let out
          try { out = node.type({ ...node.props, children: node.children }) } finally { frame = prev }
          return walk(out, key)
        }
        return { tag: node.type, props: node.props, children: node.children.map((c, i) => walk(c, `${path}>${node.type}[${c?.props?.key ?? i}]`)) }
      }
      this.tree = walk(this.el, 'root')
      for (const [k, fr] of this.frames) if (!seen.has(k)) { cleanupFrame(fr); this.frames.delete(k) }
      for (const e of effects.splice(0)) e()
      return this.tree
    }
    unmount () { for (const fr of this.frames.values()) cleanupFrame(fr); this.frames.clear() }
  }
  const flush = async (...roots) => {
    for (let n = 0; n < 30; n++) {
      await new Promise((r) => setImmediate(r))
      if (dirty) { dirty = false; for (const r of roots) r.render() }
    }
  }
  return { React, Root, flush }
}
const textOf = (t) => (t === null ? '' : typeof t === 'string' ? t : Array.isArray(t) ? t.map(textOf).join('') : textOf(t.children))
const findAll = (t, pred, out = []) => {
  if (t === null || typeof t === 'string') return out
  if (Array.isArray(t)) { for (const c of t) findAll(c, pred, out); return out }
  if (pred(t)) out.push(t)
  findAll(t.children, pred, out)
  return out
}
const button = (tree, label) => {
  const b = findAll(tree, (n) => n.tag === 'button' && textOf(n).includes(label))
  assert.equal(b.length, 1, `找按钮「${label}」`)
  return b[0]
}

// ---------------- 假宿主：slots、样式、计时器、fetch ----------------
const loadClient = (respond) => {
  const { React, Root, flush } = makeReact()
  const loaded = []
  const calls = []
  const timers = []
  const styles = []
  const reg = { 'conversation.view': [], 'conversation.input.left': [] }
  const slots = {
    inject: (name, cb) => cb(),
    register (opts, Comp) {
      const list = reg[opts.name]
      if (!list) throw new Error('没有这个槽：' + opts.name)
      const e = { opts, Comp }
      list.push(e)
      return () => { const i = list.indexOf(e); if (i >= 0) list.splice(i, 1) }
    },
  }
  const fetch = async (url, init = {}) => {
    calls.push({ url, method: init.method ?? 'GET', body: init.body === undefined ? undefined : JSON.parse(init.body), credentials: init.credentials, headers: init.headers ?? {} })
    const r = respond(url, init)
    return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => { if (r.body === undefined) throw new SyntaxError('不是 JSON'); return JSON.parse(JSON.stringify(r.body)) } }
  }
  const sandbox = {
    fetch,
    setInterval: (fn, ms) => { timers.push({ fn, ms }); return timers.length },
    clearInterval: (id) => { if (timers[id - 1]) timers[id - 1].cleared = true },
    document: {
      head: { appendChild: (el) => { styles.push(el) } },
      createElement: (tag) => ({ tag, attrs: {}, removed: false, setAttribute (k, v) { this.attrs[k] = v }, remove () { this.removed = true } }),
    },
    confirm: () => true,
    __ModuleLoader__: { load: (spec) => { loaded.push(spec) } },
  }
  sandbox.window = sandbox
  vm.createContext(sandbox)
  new vm.Script(CLIENT, { filename: 'client.js' }).runInContext(sandbox)
  assert.equal(loaded.length, 1)
  const plugin = loaded[0].factory((n) => { if (n === 'react') return React; throw new Error('require ' + n) })
  const effects = []
  plugin.apply({ get: (n) => (n === 'slots' ? slots : undefined), slots, effect: (fn) => { effects.push(fn()) } })
  return { React, Root, flush, loaded, plugin, calls, timers, styles, reg, effects }
}

const NOW = 1_900_000_000_000
const ITEMS = [
  {
    id: 't-0101-1200', at: NOW - 60_000, address: 'qq:group:20000001', where: '群 20000001', ja: 'いいね', text: '润：我也想去看看',
    replier: true, others: true, context: [{ at: NOW - 120_000, who: '路人甲', text: '周末谁去爬山' }], state: 'pending',
  },
  { id: 't-0101-1130', at: NOW - 1_800_000, address: 'qq:private:10001', where: '私聊', text: '今天好冷', state: 'asked', suggestion: '今天冷得想窝着' },
  {
    id: 't-0101-1100', at: NOW - 3_600_000, address: 'qq:private:10001', where: '私聊', text: '我去睡了', state: 'done',
    suggestion: '我先睡啦，明天见', pick: 'owner', pickedAt: NOW - 3_000_000, sentText: '我先睡啦，明天见',
  },
]
const stateBody = (over = {}) => ({ ok: true, on: true, now: NOW, mine: null, items: ITEMS, lastError: null, lastErrorAt: null, fullName: '兔兔', label: '兔', ...over })

test('client.js：自注册、id 和包名一样、接口路径是新的、不认老的信任栅栏', () => {
  assert.doesNotThrow(() => new vm.Script(CLIENT, { filename: 'client.js' }))
  assert.ok(CLIENT.includes(`'${API}'`))
  assert.ok(!CLIENT.includes('/api/local-bridge'))
  assert.ok(!CLIENT.includes('requestRejection'))
  assert.ok(!/\b20\d\d-\d\d-\d\d\b/.test(CLIENT), '注释里不带日期')
  const h = loadClient(() => ({ status: 404, body: { ok: false } }))
  assert.equal(h.loaded[0].id, PKG_NAME)
  assert.deepEqual([...h.plugin.inject], ['slots'])
  assert.equal(h.styles.length, 1)
  assert.equal(h.styles[0].attrs['data-plugin-css'], 'fish-bridge')
  const probe = h.reg['conversation.input.left']
  assert.equal(probe.length, 1)
  assert.equal(probe[0].opts.id, 'fish-bridge-teach-scope')
  assert.equal(h.reg['conversation.view'].length, 0, '没问过桥之前不挂标签')
})

test('探针：她的会话挂，别的会话撤；桥没挂接口（404）或者答的不是桥的 JSON 不挂；别的错挂上让主人看到', async () => {
  const answers = {
    'session-main': { status: 200, body: stateBody({ mine: true }) },
    other: { status: 200, body: stateBody({ mine: false }) },
    nofeature: { status: 404, body: { ok: false, error: '没有这个接口' } },
    html: { status: 200, body: undefined },
    down: { status: 503, body: { ok: false, error: '拿不到 DSH 的信任栅栏，不放行' } },
  }
  const h = loadClient((url) => {
    const sid = new URL(url, 'http://x').searchParams.get('session')
    return answers[sid] ?? { status: 200, body: stateBody() }
  })
  const Probe = h.reg['conversation.input.left'][0].Comp
  const root = new h.Root(h.React.createElement(Probe, { sessionId: 'session-main' }))
  root.render()
  await h.flush(root)
  assert.equal(h.calls[0].url, `${API}/state?session=session-main`)
  assert.equal(h.calls[0].credentials, 'same-origin')
  let view = h.reg['conversation.view']
  assert.equal(view.length, 1)
  assert.deepEqual({ id: view[0].opts.id, label: view[0].opts.label, order: view[0].opts.order }, { id: 'fish-bridge-teach', label: '审批', order: 45 })
  for (const [sid, want] of [['other', 0], ['nofeature', 0], ['html', 0], ['down', 1], ['session-main', 1], ['other', 0]]) {
    root.el = h.React.createElement(Probe, { sessionId: sid })
    root.render()
    await h.flush(root)
    view = h.reg['conversation.view']
    assert.equal(view.length, want, `会话 ${sid}`)
  }
  // 没有 sessionId 时不带 session 问
  root.el = h.React.createElement(Probe, {})
  root.render()
  await h.flush(root)
  assert.equal(h.calls.at(-1).url, `${API}/state`)
  assert.equal(h.reg['conversation.view'].length, 1)
  // 每 30 秒再问一次
  assert.ok(h.timers.some((t) => t.ms === 30_000))
  root.unmount()
  assert.equal(h.reg['conversation.view'].length, 0, '探针卸了就撤标签')
})

test('标签：分组、主人的称呼（全名 → 叫法 → 「主人」）、她选了主人的那句', async () => {
  let body = stateBody()
  const h = loadClient(() => ({ status: 200, body }))
  // 先让探针把标签挂上
  const probe = new h.Root(h.React.createElement(h.reg['conversation.input.left'][0].Comp, { sessionId: 'session-main' }))
  probe.render()
  await h.flush(probe)
  const Tab = h.reg['conversation.view'][0].Comp
  const root = new h.Root(h.React.createElement(Tab))
  root.render()
  await h.flush(root)
  let text = textOf(root.tree)
  for (const s of ['教学模式', '开着（点一下关掉）', '等你审（1）', '等她选（1）', '最近', '会标「兔兔觉得这样表达更好」', '她选的：发了你的那句', '别人的话引起的', '她写之前群里的 1 句', '你的写法']) {
    assert.ok(text.includes(s), s)
  }
  assert.ok(!text.includes('实际发出去的'), '发的就是建议那句，不重复显示')
  // 每 2 秒刷一次：换掉 /state 的回答，手动走一拍
  const tick = async () => { for (const t of h.timers.filter((x) => x.ms === 2000 && !x.cleared)) t.fn(); await h.flush(root) }
  for (const [over, want] of [
    [{ fullName: null, label: '兔' }, '会标「兔觉得这样表达更好」'],
    [{ fullName: undefined, label: undefined }, '会标「主人觉得这样表达更好」'],
    [{ fullName: '两行\n的名字', label: '兔' }, '会标「兔觉得这样表达更好」'],
    [{ fullName: '', label: '' }, '会标「主人觉得这样表达更好」'],
  ]) {
    body = stateBody(over)
    await tick()
    assert.ok(textOf(root.tree).includes(want), want)
  }
  body = stateBody()
  await tick()
  root.unmount()
  probe.unmount()
  assert.ok(h.timers.filter((t) => t.ms === 2000).every((t) => t.cleared), '卸了就停刷')
})

test('标签：放行 / 建议 / 不发了 / 再送一次 / 开关，发出去的请求', async () => {
  const body = stateBody({ items: [{ ...ITEMS[0] }, { ...ITEMS[1], state: 'suggested' }] })
  const h = loadClient((url) => (url.endsWith('/state') ? { status: 200, body } : { status: 200, body: { ok: true } }))
  const root = new h.Root(h.React.createElement(function Wrap () { return null }))
  // 直接把标签组件拿出来：先让探针挂上
  const probe = new h.Root(h.React.createElement(h.reg['conversation.input.left'][0].Comp, { sessionId: 's' }))
  probe.render()
  await h.flush(probe)
  root.el = h.React.createElement(h.reg['conversation.view'][0].Comp)
  root.render()
  await h.flush(root)
  const posts = () => h.calls.filter((c) => c.method === 'POST').map((c) => ({ url: c.url, body: c.body }))
  // 建议：草稿先填好她写的（去掉「润：」），没改就不能送
  const ta = findAll(root.tree, (n) => n.tag === 'textarea')[0]
  assert.equal(ta.props.value, '我也想去看看')
  assert.equal(button(root.tree, '把建议给她').props.disabled, true)
  ta.props.onChange({ target: { value: '我也想去，带我一个' } })
  await h.flush(root)
  assert.equal(button(root.tree, '把建议给她').props.disabled, false)
  button(root.tree, '把建议给她').props.onClick()
  await h.flush(root)
  button(root.tree, '放行').props.onClick()
  await h.flush(root)
  button(root.tree, '不发了').props.onClick()
  await h.flush(root)
  button(root.tree, '再送给她一次').props.onClick()
  await h.flush(root)
  button(root.tree, '开着（点一下关掉）').props.onClick()
  await h.flush(root)
  assert.deepEqual(posts(), [
    { url: `${API}/act`, body: { id: 't-0101-1200', action: 'suggest', text: '我也想去，带我一个' } },
    { url: `${API}/act`, body: { id: 't-0101-1200', action: 'approve' } },
    { url: `${API}/act`, body: { id: 't-0101-1200', action: 'drop' } },
    { url: `${API}/act`, body: { id: 't-0101-1130', action: 'resend' } },
    { url: `${API}/mode`, body: { on: false } },
  ])
  for (const c of h.calls.filter((x) => x.method === 'POST')) {
    assert.equal(c.headers['content-type'], 'application/json')
    assert.equal(c.credentials, 'same-origin')
  }
  root.unmount()
  probe.unmount()
})

test('标签：接口出错时说清楚是哪一种', async () => {
  let reply = { status: 403, body: {} }
  const h = loadClient(() => reply)
  const Tab = (() => { const p = new h.Root(h.React.createElement(h.reg['conversation.input.left'][0].Comp, { sessionId: 's' })); p.render(); return p })()
  await h.flush(Tab)
  const root = new h.Root(h.React.createElement(h.reg['conversation.view'][0].Comp))
  root.render()
  await h.flush(root)
  assert.ok(textOf(root.tree).includes('HTTP 403：宿主认的不是主人的身份'))
  reply = { status: 503, body: {} }
  for (const t of h.timers.filter((x) => x.ms === 2000 && !x.cleared)) t.fn()
  await h.flush(root)
  assert.ok(textOf(root.tree).includes('HTTP 503：桥拿不到宿主的鉴权，接口没开'))
  reply = { status: 409, body: { ok: false, error: '这一条已经处理过了' } }
  for (const t of h.timers.filter((x) => x.ms === 2000 && !x.cleared)) t.fn()
  await h.flush(root)
  assert.ok(textOf(root.tree).includes('HTTP 409：这一条已经处理过了'))
  root.unmount()
  Tab.unmount()
})

// ---------------- 二、接上桥 ----------------
const BRIDGE = resolve(process.env.FISH_BRIDGE_FILE ?? join(PKG, 'dist', 'fish-bridge.mjs'))
const haveBridge = existsSync(BRIDGE)
const { mod: CFG } = await loadConfigPkg()
const bridgeSkip = !haveBridge ? '没有桥（先构建 dist/fish-bridge.mjs，或者设 FISH_BRIDGE_FILE）'
  : CFG === null ? '解析不到 @mochi-fish/config（桥要用它；设 FISH_DEPS_DIR 指到放着 config/ 的目录）' : false

const startHarness = () => new Promise((resolveStart, reject) => {
  const child = spawn(process.execPath, [join(HERE, 'server.mjs'), '--bridge', BRIDGE, '--port', '0'], {
    env: { ...process.env, FISH_BRIDGE_TEST: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let out = ''
  let err = ''
  const timer = setTimeout(() => { child.kill(); reject(new Error(`预览 60 秒没起来：${err.slice(-2000)}`)) }, 60_000)
  child.stdout.on('data', (c) => {
    out += c
    const m = out.match(/^READY (\d+)$/m)
    if (m) { clearTimeout(timer); resolveStart({ child, port: Number(m[1]), stderr: () => err }) }
  })
  child.stderr.on('data', (c) => { err += c })
  child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`预览退出了（${code}）：${err.slice(-2000)}`)) })
})

test('接上桥：/state、/mode、/act 的形状，鉴权，同源', { skip: bridgeSkip }, async () => {
  const { child, port } = await startHarness()
  const base = `http://127.0.0.1:${port}`
  const call = async (method, path, body, headers = {}) => {
    const r = await fetch(base + path, {
      method,
      headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    })
    let json = null
    try { json = await r.json() } catch { /* 不是 JSON */ }
    return { status: r.status, body: json }
  }
  try {
    // 路由：新路径、写明 auth required
    const dbg = (await call('GET', '/debug')).body
    assert.deepEqual(dbg.routes.filter((r) => r.path.includes('/teach')), [{ kind: 'prefix', path: API, auth: 'required' }])
    // /state 的形状
    let r = await call('GET', `${API}/state`)
    assert.equal(r.status, 200)
    const st = r.body
    for (const k of ['ok', 'on', 'now', 'mine', 'items', 'lastError', 'fullName', 'label']) assert.ok(Object.hasOwn(st, k), `/state 有 ${k}`)
    assert.equal(st.ok, true)
    assert.equal(st.on, true)
    assert.equal(typeof st.now, 'number')
    assert.equal(st.mine, null)
    assert.equal(st.fullName, '兔兔')
    assert.equal(st.label, '兔')
    assert.equal(st.items.length, 3)
    for (const it of st.items) {
      assert.match(it.id, /^t-\d{4}-\d{4}/)
      assert.equal(it.state, 'pending')
      for (const k of ['at', 'address', 'where', 'text']) assert.ok(it[k] !== undefined, `条目有 ${k}`)
    }
    const [g1, priv, g2] = st.items
    assert.equal(g1.address, 'qq:group:20000001')
    assert.equal(priv.address, 'qq:private:10001')
    assert.equal(g2.replier, true)
    assert.equal((await call('GET', `${API}/state?session=session-main`)).body.mine, true)
    assert.equal((await call('GET', `${API}/state?session=other`)).body.mine, false)
    // 鉴权：宿主交来的 peer；没交 peer 时走 connection.admit；都拿不到 503
    for (const [h, code] of [
      [{ 'x-preview-peer': 'guest' }, 403],
      [{ 'x-preview-peer': 'aborted' }, 401],
      [{ 'x-preview-peer': 'bad' }, 503],
      [{ 'x-preview-peer': 'none' }, 200],
      [{ 'x-preview-peer': 'none', 'x-preview-admit': 'guest' }, 403],
      [{ 'x-preview-peer': 'none', 'x-preview-admit': '401' }, 401],
      [{ 'x-preview-peer': 'none', 'x-preview-admit': 'throw' }, 503],
      [{ 'x-preview-peer': 'none', 'x-preview-conn': 'none' }, 503],
    ]) {
      r = await call('GET', `${API}/state`, undefined, h)
      assert.equal(r.status, code, JSON.stringify(h))
      if (code !== 200) assert.equal(r.body?.items, undefined, '拒了就不带条目')
    }
    // 同源、只收 JSON
    r = await call('POST', `${API}/mode`, { on: false }, { origin: 'http://evil.example' })
    assert.equal(r.status, 403)
    r = await call('POST', `${API}/mode`, { on: 'yes' })
    assert.equal(r.status, 400)
    r = await call('GET', `${API}/nothing`)
    assert.equal(r.status, 404)
    // 放行：照她写的发到假 QQ
    r = await call('POST', `${API}/act`, { id: g1.id, action: 'approve' }, { origin: base })
    assert.equal(r.status, 200, JSON.stringify(r.body))
    // 建议：送进她的会话，标的是全名
    r = await call('POST', `${API}/act`, { id: priv.id, action: 'suggest', text: '东西列好了，你忙完看一眼' })
    assert.equal(r.status, 200, JSON.stringify(r.body))
    // 不发了
    r = await call('POST', `${API}/act`, { id: g2.id, action: 'drop' })
    assert.equal(r.status, 200, JSON.stringify(r.body))
    // 同一条再放行一次：409
    r = await call('POST', `${API}/act`, { id: g2.id, action: 'approve' })
    assert.equal(r.status, 409)
    const after = (await call('GET', `${API}/state`)).body.items
    const byId = Object.fromEntries(after.map((it) => [it.id, it]))
    assert.equal(byId[g1.id].state, 'sent')
    assert.ok(['suggested', 'asked'].includes(byId[priv.id].state), byId[priv.id].state)
    assert.equal(byId[priv.id].suggestion, '东西列好了，你忙完看一眼')
    assert.equal(byId[g2.id].state, 'dropped')
    const d = (await call('GET', '/debug')).body
    assert.ok(d.sent.some((m) => m.chatId === 'group:20000001' && m.text.includes('半山腰')))
    assert.ok(!d.sent.some((m) => m.text.includes('外套')), '不发了的那句没发')
    assert.ok(d.prompts.some((p) => p.text.includes('兔兔觉得这样表达更好')), '送给她的建议标的是全名，和面板上那句一样')
    // 开关
    r = await call('POST', `${API}/mode`, { on: false })
    assert.deepEqual(r.body, { ok: true, on: false })
    assert.equal((await call('GET', `${API}/state`)).body.on, false)
  } finally {
    try { await call('POST', '/debug/quit', {}) } catch { /* 已经退了 */ }
    await new Promise((r) => { const t = setTimeout(() => { child.kill(); r() }, 10_000); child.once('exit', () => { clearTimeout(t); r() }) })
  }
})
