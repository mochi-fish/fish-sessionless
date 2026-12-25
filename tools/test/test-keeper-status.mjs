import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { apply } from '../keeper/recorder.mjs'
import { compare, makeLock } from '../keeper/status.mjs'

const wait = async fn => { for (let i = 0; i < 200; i++) { const v = fn(); if (v) return v; await new Promise(r => setTimeout(r, 10)) } assert.fail('等太久') }
const ok = { lastSuccess: new Date().toISOString() }

/** 假的宿主：一个装好的包、一个按路径加载的单文件、一个官方插件，另有一个包被跳过 */
function host(t) {
  const root = mkdtempSync(join(tmpdir(), 'keeper-status-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const pkg = join(root, 'pkg')
  const single = join(root, 'bridge', 'local.mjs')
  mkdirSync(pkg)
  mkdirSync(join(root, 'bridge'))
  writeFileSync(join(pkg, 'index.js'), '1')
  writeFileSync(single, '1')
  writeFileSync(join(root, 'dsh.json'), '{"version":"0.3.0-rc.4"}')
  writeFileSync(join(root, 'package.json'), '{"dsh":{"profile":{"bundles":["good","too-old"]}}}')
  const parent = { tree: { ctx: { baseUrl: pathToFileURL(join(root, 'package.json')).href } } }
  const entry = (id, name, state = 2) => ({ id, options: { name }, fiber: { state }, parent })
  const entries = [entry('good', 'good'), entry('bridge', pathToFileURL(single).href), entry('chat', '@deepseek-ai/dsh-chat')]
  const services = {
    profileContext: { dir: root, home: root, name: 'desktop', installAnchor: join(root, 'dsh.json'), startedBundles: ['good'] },
    pluginPackages: { packageOf: name => name === 'good' ? { dir: pkg, name, version: '1.0.0' } : undefined },
  }
  const offs = []
  apply({ get: n => services[n], loader: { entries: () => entries }, effect: fn => offs.push(fn()) }, { interval: 5 })
  t.after(() => offs.forEach(off => off()))
  const read = () => { try { return JSON.parse(readFileSync(join(root, 'keeper', 'running.json'), 'utf8')) } catch { return undefined } }
  return { pkg, single, entries, read }
}

test('记下实际加载的、被跳过的，官方插件不记；热插拔以后更新', async t => {
  const h = host(t)
  const r = await wait(h.read)
  assert.equal(r.dsh, '0.3.0-rc.4')
  assert.deepEqual(r.skipped, ['too-old'])
  assert.deepEqual(r.plugins.map(p => [p.id, p.version, p.state, p.path]), [['good', '1.0.0', 'active', h.pkg], ['bridge', undefined, 'active', h.single]])
  h.entries.pop()
  h.entries.pop()
  await wait(() => h.read().plugins.length === 1)
})

test('一致时没有问题；跳过、改版本、手改、缺少、多出都说得出来', async t => {
  const h = host(t)
  const running = await wait(h.read)
  running.skipped = []
  const lock = makeLock(running)
  assert.deepEqual(await compare({ running, lock, backup: ok }), { problems: [], notes: [] })

  const say = async (r, l = lock, backup = ok) => (await compare({ running: r, lock: l, backup })).problems.join('\n')
  assert.match(await say({ ...running, skipped: ['good'], plugins: running.plugins.slice(1) }), /^被 DSH 跳过：good[^\n]*$/)
  assert.match(await say({ ...running, plugins: running.plugins.slice(1) }), /清单里有，没加载：good 1\.0\.0/)
  assert.match(await say(running, { ...lock, plugins: lock.plugins.slice(1) }), /清单里没有：good/)
  assert.match(await say(running, { ...lock, dsh: '0.3.0-rc.5' }), /DSH 是 0\.3\.0-rc\.4/)
  assert.match(await say(running, { ...lock, plugins: [{ ...lock.plugins[0], version: '0.9.0' }, lock.plugins[1]] }), /版本不同：good/)
  assert.match(await say({ ...running, plugins: [{ ...running.plugins[0], state: 'failed', error: '坏了' }, running.plugins[1]] }), /没跑起来：good 1\.0\.0（good，failed） 坏了/)
  writeFileSync(h.single, '2')
  assert.match(await say(running), /^加载以后文件又被改过[^\n]*local\.mjs$/)
})

test('官方插件没跑起来：不查它的文件；写进清单原因没变只提一句，修好了也不算问题', async t => {
  const h = host(t)
  Object.assign(h.entries[2].fiber, { state: 3, _error: new Error('冲突') })
  const running = { ...await wait(h.read), skipped: [] }
  const chat = running.plugins.find(p => p.id === 'chat')
  assert.deepEqual(chat, { id: 'chat', name: '@deepseek-ai/dsh-chat', state: 'failed', error: '冲突' })
  assert.deepEqual((await compare({ running, backup: ok })).problems, ['没跑起来：@deepseek-ai/dsh-chat（chat，failed） 冲突'])
  const lock = makeLock(running)
  assert.deepEqual(lock.plugins.map(p => p.id), ['good', 'bridge'])
  assert.deepEqual(await compare({ running, lock, backup: ok }), { problems: [], notes: ['写清单时就没跑起来：@deepseek-ai/dsh-chat（chat，failed） 冲突'] })
  assert.deepEqual(await compare({ running: { ...running, plugins: running.plugins.filter(p => p !== chat) }, lock, backup: ok }), { problems: [], notes: [] })
  const other = { ...running, plugins: running.plugins.map(p => p === chat ? { ...p, error: '另一个原因' } : p) }
  assert.deepEqual((await compare({ running: other, lock, backup: ok })).problems, ['没跑起来：@deepseek-ai/dsh-chat（chat，failed） 另一个原因'])
  const { failing, ...older } = lock
  assert.equal((await compare({ running, lock: older, backup: ok })).problems.length, 1, '旧清单没有 failing，照旧报')
  const good = { ...running, plugins: running.plugins.map(p => p.id === 'good' ? { ...p, state: 'failed' } : p) }
  assert.match((await compare({ running: good, lock, backup: ok })).problems.join('\n'), /没跑起来：good/)
})

test('备份停了、失败了会提醒；DSH 没在跑只是提一句；重写清单留着来源', async t => {
  const h = host(t)
  const running = { ...await wait(h.read), skipped: [] }
  const lock = makeLock(running)
  assert.match((await compare({ running, lock, backup: { lastSuccess: '2020-01-01T00:00:00Z', lastError: '满了' } })).problems.join('\n'), /超过两天了\n最近一次备份失败：满了/)
  const r = await compare({ running, lock, backup: ok, alive: () => false })
  assert.equal(r.problems.length, 0)
  assert.match(r.notes[0], /没在跑/)
  lock.plugins[0].source = 'npm'
  assert.equal(makeLock(running, lock).plugins[0].source, 'npm')
})
