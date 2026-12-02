// bot.mjs 的测试：不带参数跑（node test/test-bot-api.mjs，或 node --test）。
// 在系统临时目录里搭一份「装好的」机器人（bot.mjs、runner.mjs + test/fixtures/fake-deps 里假的 mineflayer / 寻路 / vec3），
// 起真进程、走真的本机接口；不连任何服务器、不用真账号。接口端口每次现找一个空的。
// 另起一份照桥的样子用 Node 权限模式围起来（只读自己的代码、依赖、config.json、token，只写 bot.log）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const PKG = join(HERE, '..')
const MARK = '.fish-minecraft-bot-test'
// 子进程的环境照桥的做法只留系统要的几个（也不带预加载的挡板：权限模式下它读不到）
const KEEP = new Set(['systemroot', 'windir', 'temp', 'tmp', 'path', 'pathext', 'comspec', 'number_of_processors', 'processor_architecture', 'os', 'home', 'userprofile', 'lang'])
const ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => KEEP.has(k.toLowerCase())))
const NO_PORTS = new Set([3080, 8765, 9000, 9001, 25568, 25580, 25592])
for (let p = 18780; p <= 18799; p++) NO_PORTS.add(p)

const scratch = mkdtempSync(join(tmpdir(), 'fish-mc-bot-test-'))
writeFileSync(join(scratch, MARK), '')
const cleanup = () => { if (existsSync(join(scratch, MARK))) rmSync(scratch, { recursive: true, force: true }) }

/** 搭一份装好的：dir/bot.mjs、runner.mjs、node_modules/{假的三样} */
const install = (name) => {
  const dir = join(scratch, name)
  for (const f of ['bot.mjs', 'runner.mjs', 'package.json']) cpSync(join(PKG, f), join(dir, f))
  for (const d of ['mineflayer', 'mineflayer-pathfinder', 'vec3']) cpSync(join(HERE, 'fixtures', 'fake-deps', d), join(dir, 'node_modules', d), { recursive: true })
  return dir
}
const freePort = async () => {
  for (;;) {
    const port = await new Promise((resolve, reject) => {
      const s = createServer()
      s.once('error', reject)
      s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)) })
    })
    if (!NO_PORTS.has(port)) return port
  }
}
const runSync = (args) => spawnSync(process.execPath, args, { env: ENV, encoding: 'utf8', timeout: 30_000 })
const start = (args) => {
  const child = spawn(process.execPath, args, { env: ENV, stdio: ['ignore', 'pipe', 'pipe'] })
  let err = ''
  child.stderr.on('data', (c) => { err += c })
  child.exited = new Promise((resolve) => child.once('exit', (code) => resolve(code)))
  child.err = () => err
  return child
}
const api = (port, token) => async (method, path, body, headers = {}) => {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: { ...(token === undefined ? {} : { 'x-fish-token': token }), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  })
  return { status: res.status, body: await res.json() }
}
const until = async (fn, ms = 15_000) => {
  const end = Date.now() + ms
  for (;;) {
    try { const v = await fn(); if (v) return v } catch { /* 还没起来 */ }
    if (Date.now() > end) throw new Error('等不到')
    await new Promise((r) => setTimeout(r, 100))
  }
}

test.after(cleanup)

test('init：生成 token，不打印内容；再跑一次不动', () => {
  const dir = install('init')
  const r1 = runSync([join(dir, 'bot.mjs'), 'init'])
  assert.equal(r1.status, 0, r1.stderr)
  const token = readFileSync(join(dir, 'token'), 'utf8')
  assert.match(token, /^[0-9a-f]{48}$/)
  assert.ok(!r1.stdout.includes(token), 'token 的内容不该打印出来')
  if (process.platform !== 'win32') assert.equal(statSync(join(dir, 'token')).mode & 0o777, 0o600)
  const r2 = runSync([join(dir, 'bot.mjs'), 'init'])
  assert.equal(r2.status, 0)
  assert.equal(readFileSync(join(dir, 'token'), 'utf8'), token)
  // --dir 指到别处：只在那里生成
  const other = join(scratch, 'init-other')
  const r3 = runSync([join(dir, 'bot.mjs'), 'init', '--dir', other])
  assert.equal(r3.status, 0, r3.stderr)
  assert.match(readFileSync(join(other, 'token'), 'utf8'), /^[0-9a-f]{48}$/)
})

test('数据目录在 node_modules 下面不认；--dir 后面没东西报用法', () => {
  const dir = install('nm')
  const r = runSync([join(dir, 'bot.mjs'), '--dir', join(scratch, 'node_modules', 'x'), '--no-connect'])
  assert.equal(r.status, 2)
  assert.match(r.stderr, /node_modules/)
  assert.ok(!existsSync(join(scratch, 'node_modules')))
  const u = runSync([join(dir, 'bot.mjs'), '--dir'])
  assert.equal(u.status, 2)
})

test('config.json 读不懂就退出，不带着缺省值硬起', () => {
  const dir = install('badcfg')
  writeFileSync(join(dir, 'config.json'), '{ 不是 json')
  const r = runSync([join(dir, 'bot.mjs'), '--no-connect'])
  assert.equal(r.status, 2)
  assert.match(r.stderr, /config\.json 读不懂/)
})

test('接口：token、Origin、动作、进服、跑程序、退出', async () => {
  const dir = install('api')
  const port = await freePort()
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ apiPort: port, username: 'fish', owner: '' }))
  assert.equal(runSync([join(dir, 'bot.mjs'), 'init']).status, 0)
  const token = readFileSync(join(dir, 'token'), 'utf8').trim()
  const child = start([join(dir, 'bot.mjs'), '--no-connect'])
  try {
    const call = api(port, token)
    await until(async () => (await call('GET', '/status')).status === 200)
    // 门
    assert.equal((await api(port)('GET', '/status')).status, 403)
    assert.equal((await api(port, 'x'.repeat(token.length))('GET', '/status')).status, 403)
    assert.equal((await call('GET', '/status', undefined, { origin: `http://127.0.0.1:${port}` })).status, 403)
    // 没进服
    let r = await call('GET', '/status')
    assert.equal(r.body.state, 'offline')
    r = await call('POST', '/act', { action: 'say', text: '在吗' })
    assert.deepEqual(r.body, { ok: false, message: '她现在不在游戏里' })
    for (const action of ['toString', 'constructor', '__proto__', 'nope']) {
      r = await call('POST', '/act', { action })
      assert.equal(r.status, 400, action)
    }
    r = await call('POST', '/run', { code: 'return 1' })
    assert.equal(r.body.ok, false)
    // 进服（假的 mineflayer 下一拍就 spawn）
    r = await call('POST', '/connect', {})
    assert.equal(r.body.ok, true)
    await until(async () => (await call('GET', '/status')).body.state === 'online')
    r = await call('GET', '/events?since=0')
    assert.ok(r.body.events.some((e) => e.type === 'joined' && e.username === 'fish'))
    r = await call('POST', '/act', { action: 'say', text: '你好   呀' })
    assert.deepEqual(r.body, { ok: true, message: '说了' })
    r = await call('POST', '/act', { action: 'follow' })
    assert.deepEqual(r.body, { ok: false, message: '没给 player，config.json 里也没写 owner' })
    r = await call('POST', '/act', { action: 'follow', player: 'alex' })
    assert.deepEqual(r.body, { ok: true, message: '开始跟着 alex' })
    r = await call('GET', '/look')
    assert.equal(r.body.ok, true)
    assert.equal(r.body.position, '1 64 2')
    assert.deepEqual(r.body.players, [{ name: 'Alex', distance: 3 }])
    assert.deepEqual(r.body.nearbyMobs, { Cow: { count: 1, nearest: 2 } })
    // 跑程序：读回刚才说的话
    r = await call('POST', '/run', { code: 'return bot.said', wait: 5 })
    assert.equal(r.body.status, 'done')
    assert.deepEqual(r.body.value, ['你好 呀'])
    // 跑久的先回 running，stop 能停，之后有 run_done 事件
    r = await call('POST', '/run', { code: 'await wait(30000)', wait: 0 })
    assert.equal(r.body.status, 'running')
    const id = r.body.id
    r = await call('POST', '/run', { code: 'return 2', wait: 0 })
    assert.match(r.body.message, /还在跑/)
    r = await call('POST', '/stop', {})
    assert.equal(r.body.message, `停下了程序 #${id}`)
    const done = await until(async () => (await call('GET', '/events?since=0')).body.events.find((e) => e.type === 'run_done' && e.id === id))
    assert.equal(done.result.status, 'stopped')
    // 请求体太大 / 不是 JSON
    r = await call('POST', '/act', undefined, { 'content-type': 'application/json' })
    assert.equal(r.status, 400)
    r = await call('GET', '/nowhere')
    assert.equal(r.status, 404)
    // 退出
    r = await call('POST', '/quit', {})
    assert.equal(r.body.ok, true)
    assert.equal(await child.exited, 0)
    assert.ok(existsSync(join(dir, 'bot.log')))
  } finally {
    child.kill()
  }
})

test('照桥的样子用 Node 权限模式围起来：有 token 照常；没有 token 说清楚、退出', async () => {
  const dir = install('fenced')
  const port = await freePort()
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ apiPort: port }))
  const s = dir.includes('\\') ? '\\' : '/'
  const fence = (d) => ['--permission', ...['node_modules' + s + '*', 'bot.mjs', 'runner.mjs', 'config.json', 'token', 'package.json'].map((p) => `--allow-fs-read=${d}${s}${p}`), `--allow-fs-write=${d}${s}bot.log`]
  // 没有 token：权限模式下写不了，退出码 2，叫人先 init
  const r0 = runSync([...fence(dir), join(dir, 'bot.mjs'), '--no-connect'])
  assert.equal(r0.status, 2, r0.stderr)
  assert.match(r0.stderr, /init/)
  assert.ok(!existsSync(join(dir, 'token')))
  // init 在围栏外面跑
  assert.equal(runSync([join(dir, 'bot.mjs'), 'init']).status, 0)
  const token = readFileSync(join(dir, 'token'), 'utf8').trim()
  const child = start([...fence(dir), join(dir, 'bot.mjs'), '--no-connect'])
  try {
    const call = api(port, token)
    await until(async () => (await call('GET', '/status')).status === 200)
    await call('POST', '/connect', {})
    await until(async () => (await call('GET', '/status')).body.state === 'online')
    // 她的程序在围栏里：读不到别的文件、起不了进程
    let r = await call('POST', '/run', { code: 'return typeof process', wait: 5 })
    assert.equal(r.body.value, 'undefined')
    r = await call('POST', '/quit', {})
    assert.equal(await child.exited, 0)
    assert.match(readFileSync(join(dir, 'bot.log'), 'utf8'), /api 127\.0\.0\.1:/)
  } finally {
    child.kill()
  }
})
