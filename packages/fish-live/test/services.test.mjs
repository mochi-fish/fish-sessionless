import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { createServices } from '../services.mjs'

const until = async (ok, what) => {
  for (let i = 0; i < 3000; i++) { if (await ok()) return; await delay(10) }
  assert.fail('等不到：' + what)
}
/** 占一个空端口再放掉 */
const freePort = () => new Promise(done => {
  const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)) })
})
const alive = pid => { try { process.kill(pid, 0); return true } catch { return false } }

/** 假程序：每次启动记一笔自己的进程号，听一个端口 */
function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'fish-live-services-'))
  const dir = join(root, 'run')
  const log = join(root, 'pids')
  writeFileSync(log, '')
  const pids = () => readFileSync(log, 'utf8').split('\n').filter(Boolean).map(Number)
  const all = []
  t.after(async () => {
    for (const s of all) s.close()
    for (const pid of pids()) if (alive(pid)) process.kill(pid, 'SIGKILL')
    await delay(50)
    rmSync(root, { recursive: true, force: true })
  })
  const mark = `require('fs').appendFileSync(${JSON.stringify(log)}, process.pid + '\\n');`
  return {
    dir, pids,
    server: (port, wait = 0) => [process.execPath, '-e', `${mark}setTimeout(() => require('net').createServer(s => s.end()).listen(${port}, '127.0.0.1'), ${wait})`],
    fails: [process.execPath, '-e', `${mark}console.error('Permission denied'); process.exit(255)`],
    make(list, o) { const s = createServices(list, dir, { every: 30, retryMs: 50, ...o }); all.push(s); return s },
  }
}
const status = (s, id) => s.state().items.find(i => i.id === id).status

test('看护：自己启动，断了重开，关掉就不再开', async t => {
  const env = setup(t)
  const port = await freePort()
  const s = env.make([{ id: 'tunnel', name: '隧道', command: env.server(port), check: 'tcp:' + port, keep: true }])
  await until(() => status(s, 'tunnel') === 'up', '自动开')
  process.kill(env.pids()[0], 'SIGKILL')
  await until(() => env.pids().length === 2 && status(s, 'tunnel') === 'up', '断了重开')
  const pid = env.pids()[1]
  await until(() => JSON.parse(readFileSync(join(env.dir, 'tunnel.json'), 'utf8')).birth, '记下来')
  await s.stop('tunnel')
  assert.ok(!alive(pid))
  await until(() => status(s, 'tunnel') === 'down', '停了')
  await delay(150)
  assert.equal(env.pids().length, 2)
  s.start('tunnel')
  await until(() => status(s, 'tunnel') === 'up', '再打开')
})

test('插件重载：程序不断、不重复开，新的一份认得它、停得掉', async t => {
  const env = setup(t)
  const port = await freePort()
  // 端口要过一会儿才通，正好在这中间重载
  const list = [{ id: 'tunnel', command: env.server(port, 400), check: 'tcp:' + port, keep: true }]
  const first = env.make(list)
  await until(() => env.pids().length === 1, '开了')
  first.close()
  const second = env.make(list)
  await until(() => status(second, 'tunnel') === 'up', '接着等到')
  second.close()
  const third = env.make(list)
  await until(() => status(third, 'tunnel') === 'up', '再重载')
  assert.equal(env.pids().length, 1)
  await third.stop('tunnel')
  assert.ok(!alive(env.pids()[0]))
})

test('配置里的命令改了：旧的那个换成新的', async t => {
  const env = setup(t)
  const port = await freePort()
  const make = wait => env.make([{ id: 'tunnel', command: env.server(port, wait), check: 'tcp:' + port, keep: true }])
  const first = make(0)
  await until(() => status(first, 'tunnel') === 'up' && JSON.parse(readFileSync(join(env.dir, 'tunnel.json'), 'utf8')).birth, '旧的')
  first.close()
  const second = make(1)
  await until(() => env.pids().length === 2 && status(second, 'tunnel') === 'up', '新的')
  assert.ok(!alive(env.pids()[0]))
})

test('启动命令改了，它又已经自己退出：马上按新的开，不等旧的', async t => {
  const env = setup(t)
  const port = await freePort()
  mkdirSync(env.dir, { recursive: true })
  writeFileSync(join(env.dir, 'voice.json'), JSON.stringify({ at: Date.now(), command: ['旧的'] }))
  const s = env.make([{ id: 'voice', command: env.server(port), check: 'tcp:' + port, keep: true, startMs: 600_000 }])
  await until(() => status(s, 'voice') === 'up', '新的')
})

test('刚开就重载：等上一份记好启动时间再接过来', async t => {
  const env = setup(t)
  const port = await freePort()
  const list = [{ id: 'tunnel', command: env.server(port), check: 'tcp:' + port, keep: true }]
  const first = env.make(list)
  await until(() => status(first, 'tunnel') === 'up', '开了')
  first.close()
  const file = join(env.dir, 'tunnel.json')
  await until(() => JSON.parse(readFileSync(file, 'utf8')).birth, '记下来')
  const full = readFileSync(file, 'utf8')
  writeFileSync(file, JSON.stringify({ ...JSON.parse(full), birth: undefined }))
  const second = env.make(list)
  await delay(150)
  writeFileSync(file, full)
  await until(() => status(second, 'tunnel') === 'up', '接过来')
  await second.stop('tunnel')
  assert.ok(!alive(env.pids()[0]))
  assert.equal(env.pids().length, 1)
})

test('别处开的、号码对不上的，都不动', async t => {
  const env = setup(t)
  const other = createServer(s => s.end())
  await new Promise(r => other.listen(0, '127.0.0.1', r))
  t.after(() => other.close())
  const { port } = other.address()
  // 旧记录里的号码现在是别的程序（这里就是测试自己）
  mkdirSync(env.dir, { recursive: true })
  writeFileSync(join(env.dir, 'tunnel.json'), JSON.stringify({ pid: process.pid, birth: '很久以前', at: 1 }))
  const s = env.make([{ id: 'tunnel', command: env.server(port), check: 'tcp:' + port, keep: true }])
  await until(() => status(s, 'tunnel') === 'up', '看到已经开着')
  await assert.rejects(s.stop('tunnel'), /不是这里开的/)
  assert.equal(env.pids().length, 0)
})

test('先后：前一项通了才开后一项；启动命令自己退出也算数', async t => {
  const env = setup(t)
  const [a, b] = [await freePort(), await freePort()]
  // 启动命令把真正的程序叫起来就退出，像 ssh 过去开语音服务
  const [node, , code] = env.server(b)
  const starter = [node, '-e', `require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(code)}], { detached: true, stdio: 'ignore' }).unref()`]
  const s = env.make([
    { id: 'tunnel', name: '隧道', command: env.server(a), check: 'tcp:' + a },
    { id: 'voice', command: starter, check: 'tcp:' + b, needs: 'tunnel', keep: true },
  ])
  await delay(150)
  assert.equal(status(s, 'voice'), 'waiting')
  assert.equal(env.pids().length, 0)
  s.startAll()
  await until(() => status(s, 'voice') === 'up', '后一项')
  assert.equal(env.pids().length, 2)
})

test('开不了：说原因；自动的隔一阵再试，手动的只试一次', async t => {
  const env = setup(t)
  const port = await freePort()
  const s = env.make([
    { id: 'auto', command: env.fails, check: 'tcp:' + port, keep: true },
    { id: 'app', command: ['/没有这个程序'], check: 'tcp:' + port },
  ])
  await until(() => env.pids().length >= 3, '再试')
  await until(() => /Permission denied/.test(s.state().items[0].error), '原因')
  s.start('app')
  await until(() => /找不到程序/.test(s.state().items[1].error), '找不到')
  await until(() => status(s, 'app') === 'down', '不再试')
  await assert.rejects(s.stop('app'), /窗口里关/)
  assert.throws(() => s.start('别的'), /没有这一项/)
})

test('服务迟迟不答，当成在忙，不重开', async t => {
  const env = setup(t)
  const real = globalThis.fetch
  t.after(() => { globalThis.fetch = real })
  globalThis.fetch = async () => { throw new DOMException('', 'TimeoutError') }
  const s = env.make([{ id: 'voice', command: env.fails, check: 'http://127.0.0.1:1/', keep: true }])
  await until(() => status(s, 'voice') === 'slow', '在忙')
  assert.equal(env.pids().length, 0)
})

test('按程序名看开没开；没人看就不查', async t => {
  const env = setup(t)
  const s = env.make([{ id: 'app', command: ['x'], check: 'process:' + basename(process.execPath) }, { id: 'gone', command: ['x'], check: 'process:no-such-app' }])
  await until(() => status(s, 'app') === 'up' && status(s, 'gone') === 'down', '两样都看清')
})

test('配置写错了只报错，不耽误直播', () => {
  const bad = item => createServices([item], '/不会用到').state().error
  assert.match(bad({ id: '大写', command: ['x'], check: 'tcp:1' }), /id/)
  assert.match(bad({ id: 'a', command: 'x y', check: 'tcp:1' }), /command/)
  assert.match(bad({ id: 'a', command: ['x'], check: 'tcp:x' }), /check/)
  assert.match(bad({ id: 'a', command: ['x'] }), /check/)
  assert.match(bad({ id: 'a', command: ['x'], check: 'tcp:1', needs: 'b' }), /needs/)
  assert.match(createServices({}, '/不会用到').state().error, /列表/)
  assert.deepEqual(createServices(undefined, '/不会用到').state(), { error: undefined, items: [] })
})
