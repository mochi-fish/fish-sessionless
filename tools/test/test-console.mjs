// console/console.js（侧栏「大肥鱼」控制台的外壳）的测试。
// 用法：node --test tools/test/test-console.mjs
// 用一份只会把组件摊开的假 React：看的是谁在画、画哪一页、有哪几行，不看样式。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const SOURCE = readFileSync(new URL('../../console/console.js', import.meta.url), 'utf8')
const React = {
  createElement: (type, props, ...children) => ({ type, props: { ...props, ...children.length && { children } } }),
  useState: v => [typeof v === 'function' ? v() : v, () => {}], useEffect() {}, useRef: current => ({ current }),
  Component: class { constructor(props) { this.props = props } },
}
/** 一个新的网页：自己的 globalThis，装进去的几个插件各带一份外壳。rev 是假装它带的是第几版 */
function browser() {
  const world = { localStorage: { kept: {}, getItem(k) { return this.kept[k] ?? null }, setItem(k, v) { this.kept[k] = v } } }
  const slots = new Map()
  const list = name => slots.get(name) ?? slots.set(name, []).get(name)
  const watchers = new Set()
  const put = (options, component) => {
    const entry = { options, component }
    list(options.name).push(entry); for (const f of [...watchers]) f(options.name)
    return () => { list(options.name).splice(list(options.name).indexOf(entry), 1); for (const f of [...watchers]) f(options.name) }
  }
  const api = {
    inject: (_, f) => f(), register: put, entries: name => list(name),
    subscribe(name, f) { const g = n => n === name && f(); watchers.add(g); return () => watchers.delete(g) },
  }
  /** 装一个插件，返回卸掉它的函数 */
  const install = (section, rev = 1) => {
    const shell = new Function('globalThis', 'localStorage', `${SOURCE.replace('const REV = 1', 'const REV = ' + rev)}\nreturn fishConsole`)(world, world.localStorage)(React)
    const offs = []
    shell.join({ slots: api, effect: f => offs.push(f()) }, { pages: [{ id: 'main', title: section.title }], view: () => `${section.title}的页面`, ...section })
    return Object.assign(() => { for (const off of offs.reverse()) off?.() }, { shell })
  }
  /** DSH 画的是 priority 最小的那个 */
  const top = name => list(name).toSorted((a, b) => a.options.priority - b.options.priority)[0]
  return { install, put, top, all: list, world, screen: () => flat(React.createElement(top('main').component)) }
}
/** 摊开成一棵只有标签的树 */
function flat(node) {
  if (Array.isArray(node)) return node.flatMap(flat)
  if (node == null || typeof node === 'boolean') return []
  if (typeof node !== 'object') return [String(node)]
  const { type, props } = node
  if (typeof type === 'function') return flat(type.prototype?.render ? Object.assign(new type(props), {}).render() : type(props))
  return [{ type, props, children: flat(props.children) }]
}
const words = nodes => nodes.map(n => typeof n === 'string' ? n : words(n.children)).join('')
const find = (nodes, hit) => nodes.flatMap(n => typeof n === 'string' ? [] : [...hit(n) ? [n] : [], ...find(n.children, hit)])
const rows = nodes => find(nodes, n => n.type === 'button' && n.props.className?.startsWith('mfc-nav-row')).map(n => words([n]))
const press = (nodes, text) => find(nodes, n => n.type === 'button' && words([n]) === text)[0].props.onClick()

const fish = { id: 'fish', pkg: '@ssamurias/dsh-fish', title: '大肥鱼', order: 10, pages: [{ id: 'now', title: '状态' }, { id: 'data', title: '数据' }], view: ({ page }) => '大肥鱼：' + page }
const live = { id: 'live', pkg: '@mochi-fish/fish-live', title: '直播', order: 20 }
const skills = { id: 'skills', pkg: '@mochi-fish/fish-skills', title: '技能', order: 30 }

test('随便装哪几个，都只有一个入口、一个页面，左列是装了的那几块', () => {
  const plugins = [fish, live, skills]
  for (let mask = 1; mask < 8; mask++) for (const flip of [false, true]) {
    const chosen = plugins.filter((_, i) => mask & 1 << i)
    const b = browser()
    for (const p of flip ? chosen.toReversed() : chosen) b.install(p)
    // 同一个 id、同一个 key：DSH 只画一个。priority 不能撞，撞了就看谁先装
    for (const name of ['sidebar.panellist', 'main']) {
      assert.equal(new Set(b.all(name).map(e => e.options.id ?? e.options.key)).size, 1)
      assert.equal(new Set(b.all(name).map(e => e.options.priority)).size, chosen.length)
    }
    assert.equal(b.top('sidebar.panellist').options.label(), '大肥鱼')
    const titles = chosen.map(p => p.title)
    if (chosen.length > 1) assert.deepEqual(rows(b.screen()), ['总览', ...titles])
    else {
      assert.equal(rows(b.screen())[0], titles[0])
      assert.match(words(b.screen()), chosen[0] === fish ? /大肥鱼：now/ : /的页面/, '只装了一个，直接就是它，不隔一层总览')
    }
  }
})

test('正在画的那个插件停用了，别的顶上；看着的那页要是它的，就回总览', () => {
  const b = browser()
  const plugins = [fish, live, skills]
  const off = plugins.map(p => b.install(p))
  const drawing = b.all('main').indexOf(b.top('main'))
  const [seen, other] = [0, 1, 2].filter(i => i !== drawing)
  press(b.screen(), plugins[seen].title)
  const page = words(b.screen())
  off[drawing]()
  assert.equal(words(b.screen()), page.replace(plugins[drawing].title, ''), '换了一份外壳在画，看着的那页不变')
  off[seen]()
  assert.deepEqual(rows(b.screen())[0], plugins[other].title)
})

test('几个插件带的外壳新旧不一样时，画的是最新的那份', () => {
  for (const order of [[1, 3, 2], [3, 1, 2], [2, 1, 3]]) {
    const b = browser()
    const plugins = [fish, live, skills].map((p, i) => [p, order[i]])
    for (const [p, rev] of plugins) b.install(p, rev)
    assert.equal(b.all('main').indexOf(b.top('main')), order.indexOf(3))
    assert.deepEqual(rows(b.screen()), ['总览', '大肥鱼', '直播', '技能'], '旧外壳登记的那几块，新外壳也读得懂')
  }
})

test('记着上次看到哪一页，换页不回到头', () => {
  const b = browser()
  b.install(fish); b.install(live)
  press(b.screen(), '大肥鱼')
  assert.match(words(b.screen()), /大肥鱼：now/)
  press(b.screen(), '数据')
  assert.match(words(b.screen()), /大肥鱼：data/)
  const again = browser()
  again.world.localStorage.kept = b.world.localStorage.kept
  again.install(fish); again.install(live)
  assert.match(words(again.screen()), /大肥鱼：data/)
})

test('等人看一眼的事标出个数；一个插件算不出状态，别的照常', () => {
  const b = browser()
  const { shell } = b.install({ ...fish, feed: { get: () => ({ data: {} }), subscribe: () => () => {} }, sum: () => ({ text: '醒着', todo: [{ text: '她问你一件事', page: 'now' }, { text: '升级没装进去', page: 'data' }] }) })
  b.install({ ...live, sum() { throw new Error('坏了') } })
  assert.ok(shell)
  const home = words(b.screen())
  assert.match(home, /等你看一眼.*她问你一件事.*升级没装进去/)
  assert.match(home, /读不出状态：坏了/)
  assert.equal(words(flat(React.createElement(b.top('sidebar.panellist.trailing').component))), '2')
  press(b.screen(), '大肥鱼2')
  assert.deepEqual(rows(b.screen()).filter(r => /状态|数据/.test(r)), ['状态1', '数据1', '状态1', '数据1'], '宽窄两种左列都标')
})

test('旧版 dsh-fish 只登记在「设置」里：收进来；它升上来自己接了，就让开', () => {
  const b = browser()
  b.install(skills)
  const gone = b.put({ name: 'settings.section', id: 'fish', order: 20, label: () => '大肥鱼' }, () => '旧的设置页')
  b.put({ name: 'settings.section', id: 'other', order: 30 }, () => '别人的设置页')
  assert.deepEqual(rows(b.screen()), ['总览', '大肥鱼', '技能'])
  press(b.screen(), '大肥鱼')
  assert.match(words(b.screen()), /旧的设置页/)
  gone()
  assert.deepEqual(rows(b.screen()), ['技能'])
  b.put({ name: 'settings.section', id: 'fish', order: 20 }, () => '旧的设置页')
  b.install(fish)
  press(b.screen(), '大肥鱼')
  assert.match(words(b.screen()), /大肥鱼：now/)
})

test('窗口藏起来就停表，不空转；露出来马上读，几个地方一起看只读一次', async t => {
  const timers = new Map()
  t.mock.method(globalThis, 'setTimeout', (f, ms) => { const id = timers.size + 1; timers.set(id, { f, ms }); return id })
  t.mock.method(globalThis, 'clearTimeout', id => { if (timers.has(id)) timers.get(id).off = true })
  const due = () => [...timers.values()].filter(x => !x.off)
  const b = browser()
  const page = b.world.document = Object.assign(new EventTarget(), { hidden: true })
  const turn = hidden => { page.hidden = hidden; page.dispatchEvent(new Event('visibilitychange')) }
  const { shell } = b.install(fish)
  let reads = 0
  const news = shell.feed(async () => ++reads)
  const offs = [news.subscribe(() => {}, 5000), news.subscribe(() => {}, 60_000)]
  assert.equal(due().length, 0, '打开时就在后台：一个表都不开')
  turn(false)
  assert.deepEqual(due().map(x => x.ms), [0], '露出来，一次都没读过就马上读')
  const [first] = due(); first.off = true
  await first.f()
  assert.equal(reads, 1)
  assert.equal(due().length, 1)
  assert.ok(due()[0].ms > 4000 && due()[0].ms <= 5000, '按最勤的那个来')
  turn(true)
  assert.equal(due().length, 0, '又藏起来，表停了')
  turn(false)
  assert.equal(due().length, 1)
  for (const off of offs) off()
  assert.equal(due().length, 0)
  turn(true); turn(false)
  assert.equal(due().length, 0, '没人看了，露出来也不读')
})

test('抄进各插件的那份，和原件一样', () => {
  const run = spawnSync(process.execPath, [fileURLToPath(new URL('../console-sync.mjs', import.meta.url)), '--check'], { encoding: 'utf8' })
  assert.equal(run.status, 0, run.stderr)
})
