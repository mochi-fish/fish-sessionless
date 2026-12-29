// core.test.mjs —— ledger-core.mjs 的单元测试（node:test，零依赖）。
// 用法（在 packages/ledger-core 下）：node --test "test/*.test.mjs"
// - 只写临时目录（os.tmpdir() 下的 fish-ledger-core-test-*，跑完删掉；KEEP=1 留着）。
// - 号码、原话一律虚构；跑完扫整个临时目录，哨兵串和虚构号码出现 0 次。
// - 不碰真家目录：根、家目录都是临时目录；开头断言 FISH_LEDGER_DIR 不在真家目录的 .dsh-fish-ledger / .dsh 下面。
// - 环境变量 FISH_LEDGER_CORE 可以指到别的核心副本（契约测试用），缺省是 ../ledger-core.mjs。

import { test, describe, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const CORE = process.env.FISH_LEDGER_CORE || path.join(HERE, '..', 'ledger-core.mjs')
const C = await import(pathToFileURL(CORE).href)

// ---------------------------------------------------------------- 临时目录和真家目录的守卫

const WIN = process.platform === 'win32'
const ck = (p) => (WIN ? path.resolve(p).toLowerCase() : path.resolve(p))
const under = (p, dir) => ck(p) === ck(dir) || ck(p).startsWith(ck(dir) + path.sep)
const REAL_HOME = os.userInfo().homedir // 不看环境变量的真家目录
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fish-ledger-core-test-'))
process.env.FISH_LEDGER_DIR = path.join(TMP, 'ledger-env')
for (const bad of [path.join(REAL_HOME, '.dsh-fish-ledger'), path.join(REAL_HOME, '.dsh'), path.join(REAL_HOME, '.dsh-fish')]) {
  assert.ok(!under(process.env.FISH_LEDGER_DIR, bad), 'FISH_LEDGER_DIR 不许在真家目录的账本 / .dsh 下面')
  assert.ok(!under(TMP, bad), '测试目录不许在真家目录的账本 / .dsh 下面')
  assert.ok(!under(CORE, bad), '测的核心不许是真家目录 .dsh 下的那份')
}
assert.ok(under(TMP, os.tmpdir()) && path.basename(TMP).startsWith('fish-ledger-core-test-'))

const opened = [] // 所有开过的写者，最后都 close（Windows 上开着的 fd 删不掉目录）
const readOnlyFiles = []
const children = []
after(() => {
  for (const w of opened) { try { w.close('test-end') } catch { /* */ } }
  for (const c of children) { try { c.kill() } catch { /* */ } }
  for (const f of readOnlyFiles) { try { fs.chmodSync(f, 0o666) } catch { /* */ } }
  if (process.env.KEEP === '1') { console.log('# 留着测试目录：' + TMP); return }
  if (under(TMP, os.tmpdir()) && path.basename(TMP).startsWith('fish-ledger-core-test-')) fs.rmSync(TMP, { recursive: true, force: true })
})

// ---------------------------------------------------------------- 夹具（全是虚构的）

const KEY = Buffer.from(Array.from({ length: 32 }, (_, i) => i))
const KEY2 = Buffer.alloc(32, 7)
const SALT_HEX = KEY.toString('hex')
const OWNER_QQ = '10000001'
const GROUP_QQ = '20000001'
const GUEST_QQ = '30000001'
const SENTINELS = ['哨兵-私聊原话-7Q', '哨兵-群里原话-3K', '哨兵-工具结果-9Z', '哨兵-她说的话-5M']
const FAKE_NUMBERS = [OWNER_QQ, GROUP_QQ, GUEST_QQ]
const OWNER = C.pseudoId(KEY, 'qq:private', OWNER_QQ)
const META = { schema: 1, epoch: 1, createdAt: '2026-11-20T03:00:00.000Z', tzOffsetMin: 540, by: 'test', owner: { qqPrivate: OWNER } }
const T0 = '2026-11-20T03:00:00.000Z' // 东京 11-20 12:00

const err = (code) => Object.assign(new Error('test ' + code), { code })
const isLedger = (p) => /ledger-\d{4}-\d{2}(-p\d{3})?\.jsonl$/.test(String(p))

function clock(start = T0) {
  let t = typeof start === 'number' ? start : Date.parse(start)
  return { now: () => t, add(ms) { t += ms }, set(iso) { t = Date.parse(iso) }, get t() { return t } }
}

let rootN = 0
function mkRoot(name = 'x', opts = {}) {
  const root = path.join(TMP, 'roots', `r${++rootN}-${name}`)
  fs.mkdirSync(root, { recursive: true })
  if (opts.meta !== false) fs.writeFileSync(path.join(root, 'meta.json'), typeof opts.meta === 'string' ? opts.meta : JSON.stringify(opts.meta ?? META))
  if (opts.salt !== false) fs.writeFileSync(path.join(root, 'salt'), opts.salt ?? SALT_HEX + '\n')
  if (opts.enabled) {
    fs.mkdirSync(path.join(root, 'proxy'), { recursive: true })
    fs.writeFileSync(path.join(root, 'proxy', 'enabled'), JSON.stringify({ schema: 1, by: 'test' }))
  }
  return root
}

function W(o) {
  const w = C.openWriter({ writer: 'bridge', ...o })
  opened.push(w)
  return w
}

/** 包一层 fs：记 fd → 路径，可换 writeSync / readSync / mkdirSync / unlinkSync / renameSync / writeFileSync / openSync。 */
function makeFs() {
  const fds = new Map()
  const h = {}
  const f = { ...fs }
  f.hooks = h
  f.calls = { ledgerWrite: 0 }
  f.openSync = (p, ...a) => {
    if (h.openSync) { const r = h.openSync(String(p), a); if (r !== undefined) return r }
    const fd = fs.openSync(p, ...a)
    fds.set(fd, String(p))
    return fd
  }
  f.closeSync = (fd) => { fds.delete(fd); return fs.closeSync(fd) }
  f.writeSync = (fd, ...a) => {
    const p = fds.get(fd) ?? ''
    if (isLedger(p)) f.calls.ledgerWrite++
    return h.writeSync ? h.writeSync(fd, p, a) : fs.writeSync(fd, ...a)
  }
  f.readSync = (fd, ...a) => (h.readSync ? h.readSync(fd, fds.get(fd) ?? '', a) : fs.readSync(fd, ...a))
  f.mkdirSync = (...a) => (h.mkdirSync ? h.mkdirSync(a) : fs.mkdirSync(...a))
  f.unlinkSync = (...a) => (h.unlinkSync ? h.unlinkSync(a) : fs.unlinkSync(...a))
  f.renameSync = (...a) => (h.renameSync ? h.renameSync(a) : fs.renameSync(...a))
  f.writeFileSync = (...a) => (h.writeFileSync ? h.writeFileSync(a) : fs.writeFileSync(...a))
  return f
}

function readAll(root, writer = 'bridge') {
  const dir = path.join(root, writer)
  const files = C.listLedgerFiles(dir)
  const rows = []
  const bad = []
  const torn = []
  for (const f of files) {
    const r = C.readRows(f.file)
    rows.push(...r.rows)
    for (const b of r.bad) bad.push({ ...b, name: f.name })
    if (r.torn) torn.push({ ...r.torn, name: f.name })
  }
  return { rows, bad, torn, files }
}

function assertContinuous(rows, msg = '') {
  const ids = rows.map((r) => r.id)
  assert.equal(new Set(ids).size, ids.length, `id 不重复 ${msg}`)
  for (let i = 1; i < rows.length; i++) assert.equal(rows[i].lseq, rows[i - 1].lseq + 1, `lseq 连续 ${msg} @${i}: ${rows[i - 1].lseq} → ${rows[i].lseq}`)
}

const craft = (lseq, extra = {}) => JSON.stringify({ schema: 1, writer: 'bridge', epoch: 1, lseq, id: `b1-${lseq}`, kind: 'op', ref: { layer: 'writer', action: 'test' }, data: null, ...extra })
function writeLedger(root, name, lines, { tail = '\n', writer = 'bridge' } = {}) {
  const dir = path.join(root, writer)
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, name)
  fs.writeFileSync(file, lines.length ? lines.join('\n') + tail : '')
  return file
}
const ops = (rows, action) => rows.filter((r) => r.kind === 'op' && r.ref?.action === action)

async function spawnAlive() {
  const c = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true })
  children.push(c)
  await new Promise((r) => c.once('spawn', r))
  return c.pid
}
async function deadPid() {
  const c = spawn(process.execPath, ['-e', ''], { stdio: 'ignore', windowsHide: true })
  await new Promise((r) => c.once('exit', r))
  await new Promise((r) => setTimeout(r, 50))
  const isDead = (pid) => { try { process.kill(pid, 0); return false } catch (e) { return e.code === 'ESRCH' } }
  if (isDead(c.pid)) return c.pid
  for (let p = 4_194_300; p > 4_000_000; p -= 4) if (isDead(p)) return p
  throw new Error('找不到不在的 pid')
}

// ================================================================ 根

describe('根', () => {
  const home = path.join(TMP, 'home-a')
  const plugins = path.join(home, '.dsh', 'local-plugins')
  const live = path.join(plugins, 'local-bridge.mjs')
  const plugLive = path.join(plugins, 'fish-ledger', 'index.mjs')
  const copy = path.join(TMP, 'copy-a', 'local-bridge.mjs')
  const dshCopy = path.join(TMP, 'profile-copy', '.dsh')
  const jDsh = path.join(TMP, 'junction-dsh')
  const jPlugins = path.join(TMP, 'junction-plugins')
  fs.mkdirSync(path.join(plugins, 'fish-ledger'), { recursive: true })
  fs.writeFileSync(live, '// 假的桥\n')
  fs.writeFileSync(plugLive, '// 假的插件\n')
  fs.mkdirSync(path.dirname(copy), { recursive: true })
  fs.writeFileSync(copy, '// 副本\n')
  fs.mkdirSync(dshCopy, { recursive: true })
  fs.symlinkSync(path.join(home, '.dsh'), jDsh, WIN ? 'junction' : 'dir')
  fs.symlinkSync(plugins, jPlugins, WIN ? 'junction' : 'dir')
  const want = path.join(home, '.dsh-fish-ledger')
  const R = (env, selfFile = live, liveFile = live) => C.ledgerRoot({ env, selfFile, liveFile, home })

  test('给了绝对 FISH_LEDGER_DIR 用它（副本也照用）', () => {
    const abs = path.join(TMP, 'some-root')
    assert.deepEqual(R({ FISH_LEDGER_DIR: abs }, copy), { root: path.resolve(abs), why: 'env' })
    assert.deepEqual(C.proxyLedgerRoot({ env: { FISH_LEDGER_DIR: abs }, home }), { root: path.resolve(abs), why: 'env' })
  })
  test('相对的 FISH_LEDGER_DIR → env-relative', () => {
    for (const rel of ['rel/x', '.\\x', 'x']) {
      assert.deepEqual(R({ FISH_LEDGER_DIR: rel }), { root: null, why: 'env-relative' })
      assert.deepEqual(C.proxyLedgerRoot({ env: { FISH_LEDGER_DIR: rel, BILI_LAUNCHER_LANE: 'dsh' }, home }), { root: null, why: 'env-relative' })
    }
  })
  test('空串的 FISH_LEDGER_DIR 当没给', () => {
    assert.deepEqual(R({ FISH_LEDGER_DIR: '' }), { root: want, why: 'live' })
  })
  test('没给、是上线位置 → 家目录（桥和插件）', () => {
    assert.deepEqual(R({}), { root: want, why: 'live' })
    assert.deepEqual(R({}, plugLive, plugLive), { root: want, why: 'live' })
  })
  test('上线位置换了大小写、经 junction 也算同一个文件', () => {
    if (WIN) assert.deepEqual(R({}, live.toUpperCase()), { root: want, why: 'live' })
    assert.deepEqual(R({}, path.join(jPlugins, 'local-bridge.mjs')), { root: want, why: 'live' })
  })
  test('没给、是副本 → not-live；selfFile 缺也是 not-live', () => {
    assert.deepEqual(R({}, copy), { root: null, why: 'not-live' })
    assert.deepEqual(C.ledgerRoot({ env: {}, liveFile: live, home }), { root: null, why: 'not-live' })
    assert.deepEqual(R({}, plugLive, live), { root: null, why: 'not-live' })
  })
  test('上线位置但 DSH_HOME 指拷贝 → dsh-home', () => {
    assert.deepEqual(R({ DSH_HOME: dshCopy }), { root: null, why: 'dsh-home' })
    assert.deepEqual(R({ DSH_HOME: path.join(TMP, 'nowhere', '.dsh') }), { root: null, why: 'dsh-home' })
  })
  test('DSH_HOME 写成 ~/.dsh、~\\.dsh、换大小写、经 junction → 照样算缺省', () => {
    for (const d of ['~/.dsh', '~\\.dsh', path.join(home, '.dsh'), jDsh, ...(WIN ? [path.join(home, '.DSH')] : [])]) {
      assert.deepEqual(R({ DSH_HOME: d }), { root: want, why: 'live' }, d)
    }
  })
  test('DSH_FISH_HOME 设了 → fish-home', () => {
    assert.deepEqual(R({ DSH_FISH_HOME: path.join(home, '.dsh-fish') }), { root: null, why: 'fish-home' })
  })
  test('proxyLedgerRoot：没有 BILI_LAUNCHER_LANE=dsh → lane；dsh 车道 + 拷贝 → dsh-home；fish-home；缺省', () => {
    const P = (env) => C.proxyLedgerRoot({ env, home })
    assert.deepEqual(P({}), { root: null, why: 'lane' })
    assert.deepEqual(P({ BILI_LAUNCHER_LANE: 'other' }), { root: null, why: 'lane' })
    assert.deepEqual(P({ BILI_LAUNCHER_LANE: 'dsh', DSH_HOME: dshCopy }), { root: null, why: 'dsh-home' })
    assert.deepEqual(P({ BILI_LAUNCHER_LANE: 'dsh', DSH_FISH_HOME: 'x' }), { root: null, why: 'fish-home' })
    assert.deepEqual(P({ BILI_LAUNCHER_LANE: 'dsh', DSH_HOME: '~/.dsh' }), { root: want, why: 'live' })
    assert.deepEqual(P({ BILI_LAUNCHER_LANE: 'dsh' }), { root: want, why: 'live' })
  })
  test('proxyLedgerRoot：车道记号先认 TRILLION_LAUNCHER_LANE，没有才看 BILI_LAUNCHER_LANE', () => {
    const P = (env) => C.proxyLedgerRoot({ env, home })
    assert.deepEqual(P({ TRILLION_LAUNCHER_LANE: 'dsh' }), { root: want, why: 'live' }, '只有新名')
    assert.deepEqual(P({ TRILLION_LAUNCHER_LANE: 'dsh', BILI_LAUNCHER_LANE: 'dsh' }), { root: want, why: 'live' }, '新旧都写（trillion 的 launcher）')
    assert.deepEqual(P({ BILI_LAUNCHER_LANE: 'dsh' }), { root: want, why: 'live' }, '只有旧名（fork 以前的代理）')
    assert.deepEqual(P({ TRILLION_LAUNCHER_LANE: 'other', BILI_LAUNCHER_LANE: 'dsh' }), { root: null, why: 'lane' }, '新名在就只看新名')
    assert.deepEqual(P({ TRILLION_LAUNCHER_LANE: 'other' }), { root: null, why: 'lane' })
    assert.deepEqual(P({ TRILLION_LAUNCHER_LANE: 'dsh', DSH_HOME: dshCopy }), { root: null, why: 'dsh-home' }, '新名也照样核家目录')
    assert.deepEqual(P({ TRILLION_LAUNCHER_LANE: 'dsh', NODE_ENV: 'test' }), { root: null, why: 'test' }, '新名也照样认测试环境')
  })
  test('proxyLedgerRoot：测试里起的代理（NODE_ENV=test / NODE_TEST_CONTEXT）没给 FISH_LEDGER_DIR → test；给了照用', () => {
    const P = (env) => C.proxyLedgerRoot({ env, home })
    assert.deepEqual(P({ BILI_LAUNCHER_LANE: 'dsh', NODE_ENV: 'test' }), { root: null, why: 'test' })
    assert.deepEqual(P({ BILI_LAUNCHER_LANE: 'dsh', NODE_TEST_CONTEXT: 'child-v8' }), { root: null, why: 'test' })
    assert.deepEqual(P({ BILI_LAUNCHER_LANE: 'dsh', NODE_ENV: 'production' }), { root: want, why: 'live' })
    assert.deepEqual(P({ BILI_LAUNCHER_LANE: 'dsh', NODE_TEST_CONTEXT: '' }), { root: want, why: 'live' })
    const abs = path.join(TMP, 'ledger-test-env')
    assert.deepEqual(P({ BILI_LAUNCHER_LANE: 'dsh', NODE_ENV: 'test', FISH_LEDGER_DIR: abs }), { root: path.resolve(abs), why: 'env' })
  })
  test('realpath 抛错时退回 resolve', () => {
    const boom = () => { throw err('EIO') }
    assert.deepEqual(C.ledgerRoot({ env: {}, selfFile: live, liveFile: live, home, realpath: boom }), { root: want, why: 'live' })
    assert.deepEqual(C.ledgerRoot({ env: {}, selfFile: copy, liveFile: live, home, realpath: boom }), { root: null, why: 'not-live' })
  })
  test('ledgerRoot 不碰根目录存不存在', () => {
    assert.ok(!fs.existsSync(want))
    R({})
    assert.ok(!fs.existsSync(want))
  })
})

// ================================================================ 打不开的几种（no-root / off）

describe('openWriter 打不开时什么都不写', () => {
  test('根不存在 → no-root/missing，不建根', () => {
    const root = path.join(TMP, 'roots', 'never-made')
    const w = W({ root, now: clock().now })
    assert.equal(w.state().state, 'no-root')
    assert.equal(w.state().reason, 'missing')
    assert.equal(w.append('op', { ref: { layer: 'writer' } }), null)
    w.tick()
    assert.ok(!fs.existsSync(root), '写者从不建根')
    assert.equal(w.key, null)
  })
  test('root 是 null → no-root', () => {
    const w = W({ root: null })
    assert.equal(w.state().state, 'no-root')
    assert.equal(w.append('op', {}), null)
  })
  test('meta.json 缺 → off/no-meta，不建子目录、不拿锁', () => {
    const root = mkRoot('nometa', { meta: false })
    const w = W({ root, now: clock().now })
    assert.deepEqual([w.state().state, w.state().reason], ['off', 'no-meta'])
    assert.ok(!fs.existsSync(path.join(root, 'bridge')))
    assert.equal(w.key, null)
    assert.equal(w.meta, null)
  })
  test('meta.json 坏的几种 → off/no-meta', () => {
    const bads = [
      '{not json',
      JSON.stringify({ ...META, schema: 2 }),
      JSON.stringify({ ...META, epoch: 0 }),
      JSON.stringify({ ...META, epoch: '1' }),
      JSON.stringify({ ...META, tzOffsetMin: 900 }),
      JSON.stringify({ ...META, tzOffsetMin: 1.5 }),
      JSON.stringify({ ...META, owner: undefined }),
      JSON.stringify({ ...META, owner: { qqPrivate: 'h' + 'z'.repeat(16) } }),
      JSON.stringify([META]),
    ]
    for (const m of bads) {
      const root = mkRoot('badmeta', { meta: m })
      const w = W({ root, now: clock().now })
      assert.deepEqual([w.state().state, w.state().reason], ['off', 'no-meta'], m)
      assert.ok(!fs.existsSync(path.join(root, 'bridge')))
      assert.equal(C.readMeta(root), null)
    }
    const ok = mkRoot('bommeta', { meta: '\ufeff' + JSON.stringify(META) })
    assert.equal(C.readMeta(ok)?.epoch, 1, 'BOM 去掉以后照读')
  })
  test('主人没有 QQ：qqPrivate 明写 null 就是一本好账，漏写、写成别的照旧不认（0.2.6）', () => {
    const root = mkRoot('noqq', { meta: JSON.stringify({ ...META, owner: { qqPrivate: null } }) })
    const w = W({ root, now: clock().now })
    assert.equal(w.state().state, 'on')
    assert.equal(w.meta.owner.qqPrivate, null)
    w.close('test')
    for (const owner of [{}, { qqPrivate: '' }, { qqPrivate: 0 }, { qqPrivate: false }, null]) {
      assert.equal(C.readMeta(mkRoot('noqqbad', { meta: JSON.stringify({ ...META, owner }) })), null, JSON.stringify(owner))
    }
    // 这样的账里没有主人的 QQ 私聊：哪个号的私聊都按那个聊天算，不会当成主人；桌面和 Telegram 的主人照认
    const cls = (o) => C.classifyUserMessage(KEY, { ownerPseudo: null, ...o })
    const dm = cls({ rpcId: 'sys-im-qq-1794000000000-1-m', blocks: '（QQ 私聊 · qq:private:' + OWNER_QQ + '）\nx' })
    assert.deepEqual(dm.readers, ['fish', 'qq:private:' + OWNER])
    assert.deepEqual(cls({ sourceKind: 'user', clientTimeZone: 'Asia/Tokyo' }).readers, ['fish', 'owner'])
    assert.deepEqual(cls({ rpcId: 'sys-im-telegram-1794000000000-1-a', blocks: '（Telegram 私聊 · telegram:owner）\nx' }).readers, ['fish', 'owner'])
  })
  test('ownerMatches：两边都没有 QQ 才算对得上，只有一边有就不是同一本账（0.2.6）', () => {
    const book = { owner: { qqPrivate: OWNER } }
    const noQq = { owner: { qqPrivate: null } }
    assert.equal(C.ownerMatches(KEY, book, OWNER_QQ), true)
    assert.equal(C.ownerMatches(KEY, book, GROUP_QQ), false)
    for (const none of ['0', '', null, undefined]) {
      assert.equal(C.ownerMatches(KEY, noQq, none), true, String(none))
      assert.equal(C.ownerMatches(KEY, book, none), false, '账本有、身份没有：' + String(none))
    }
    assert.equal(C.ownerMatches(KEY, noQq, OWNER_QQ), false, '身份有、账本没有')
    for (const bad of [null, undefined, {}, { owner: null }, { owner: {} }]) {
      assert.equal(C.ownerMatches(KEY, bad, '0'), false)
      assert.equal(C.ownerMatches(KEY, bad, OWNER_QQ), false)
    }
    assert.equal(C.ownerMatches(null, book, OWNER_QQ), false, '没有盐')
  })
  test('salt 缺 / 坏 → off/no-salt；没有键时写者不写、不退回裸 sha256', () => {
    for (const s of [false, 'xyz', SALT_HEX.toUpperCase(), SALT_HEX.slice(1), SALT_HEX + '\n\n', ' ' + SALT_HEX, SALT_HEX + '\r\n']) {
      const root = mkRoot('badsalt', { salt: s })
      const w = W({ root, now: clock().now })
      assert.deepEqual([w.state().state, w.state().reason], ['off', 'no-salt'], String(s))
      assert.equal(w.key, null)
      assert.ok(!fs.existsSync(path.join(root, 'bridge')))
      assert.equal(C.loadKey(root), null)
    }
    for (const s of [SALT_HEX, SALT_HEX + '\n']) {
      const root = mkRoot('goodsalt', { salt: s })
      assert.deepEqual(C.loadKey(root), KEY)
    }
  })
  test('代理没有 enabled → off/not-enabled、不拿锁；enabled 出现后过一分钟接上', () => {
    const root = mkRoot('proxy-off')
    const cl = clock()
    const w = W({ root, writer: 'proxy', now: cl.now })
    assert.deepEqual([w.state().state, w.state().reason], ['off', 'not-enabled'])
    assert.ok(!fs.existsSync(path.join(root, 'proxy', 'writer.lock')))
    fs.mkdirSync(path.join(root, 'proxy'), { recursive: true })
    fs.writeFileSync(path.join(root, 'proxy', 'enabled'), '{}')
    cl.add(30_000)
    w.tick()
    assert.equal(w.state().state, 'off', '不到一分钟不看')
    cl.add(30_000)
    w.tick()
    assert.equal(w.state().state, 'on')
    assert.ok(fs.existsSync(path.join(root, 'proxy', 'writer.lock')))
    const r = w.append('usage', { ref: { layer: 'provider' } })
    assert.match(r.id, /^g1-\d+$/)
    // enabled 被挪走：写 op/off、放锁
    fs.unlinkSync(path.join(root, 'proxy', 'enabled'))
    cl.add(60_000)
    w.tick()
    assert.deepEqual([w.state().state, w.state().reason], ['off', 'not-enabled'])
    assert.ok(!fs.existsSync(path.join(root, 'proxy', 'writer.lock')), '放锁')
    const { rows } = readAll(root, 'proxy')
    assert.equal(ops(rows, 'off').at(-1).data.why, 'not-enabled')
    assertContinuous(rows)
  })
  test('writer 认不出 → error、append 回 null', () => {
    const w = W({ root: mkRoot('badwriter'), writer: 'nobody' })
    assert.equal(w.state().state, 'error')
    assert.equal(w.append('op', {}), null)
  })
  test('off 文件在：拿着锁、不写任何行；off 消失后一分钟内接上，写 writer-start', () => {
    const root = mkRoot('offfile')
    fs.writeFileSync(path.join(root, 'off'), '')
    const cl = clock()
    const w = W({ root, now: cl.now })
    assert.deepEqual([w.state().state, w.state().reason], ['off', 'off-file'])
    assert.ok(fs.existsSync(path.join(root, 'bridge', 'writer.lock')), '锁留着')
    assert.equal(C.listLedgerFiles(path.join(root, 'bridge')).length, 0, '一行都不写')
    assert.equal(w.append('op', {}), null)
    assert.equal(w.state().skipped.off, 1)
    fs.unlinkSync(path.join(root, 'off'))
    cl.add(60_000)
    w.tick()
    assert.equal(w.state().state, 'on')
    w.append('op', { ref: { layer: 'writer', action: 'x' } })
    // off 再出现：写 op/off、关 fd、锁留着
    fs.writeFileSync(path.join(root, 'off'), 'anything')
    cl.add(60_000)
    w.tick()
    assert.deepEqual([w.state().state, w.state().reason], ['off', 'off-file'])
    assert.ok(fs.existsSync(path.join(root, 'bridge', 'writer.lock')))
    fs.unlinkSync(path.join(root, 'off'))
    cl.add(60_000)
    w.tick()
    assert.equal(w.state().state, 'on')
    const { rows } = readAll(root)
    const starts = ops(rows, 'writer-start')
    assert.deepEqual(starts.map((r) => r.data.resume), [false, true], '第一次 resume:false，恢复时 resume:true')
    assert.equal(ops(rows, 'off')[0].data.why, 'off-file')
    assertContinuous(rows)
  })
  // 打开那一刻 meta.json / salt 读不出（杀软、备份软件占着）、根晚到，原来整段开机都不记
  test('打开那一刻 meta.json / salt 读不出（EBUSY 一次）：一分钟后重开、接上；不到一分钟不看', () => {
    for (const which of ['meta.json', 'salt']) {
      const root = mkRoot('busy-' + which.replace('.', ''))
      const f = makeFs()
      let busy = 1
      const real = fs.readFileSync
      f.readFileSync = (p, ...a) => {
        if (busy > 0 && path.basename(String(p)) === which && path.dirname(String(p)) === root) { busy -= 1; throw err('EBUSY') }
        return real(p, ...a)
      }
      const cl = clock()
      const w = W({ root, now: cl.now, fs: f })
      assert.deepEqual([w.state().state, w.state().reason], ['off', which === 'salt' ? 'no-salt' : 'no-meta'], which)
      assert.ok(!fs.existsSync(path.join(root, 'bridge')), '打不开时不建子目录')
      cl.add(30_000)
      w.tick()
      assert.equal(w.state().state, 'off', '不到一分钟不看')
      cl.add(30_000)
      w.tick()
      assert.equal(w.state().state, 'on', which + '：一分钟后接上')
      assert.ok(w.append('op', { ref: { layer: 'writer', action: 'x' } }) !== null)
      const { rows } = readAll(root)
      assert.equal(ops(rows, 'writer-start').length, 1)
      assertContinuous(rows)
    }
  })
  test('根晚到（打开时还不在）：一分钟后接上；不在的时候 tick 从不建根', () => {
    const root = path.join(TMP, 'roots', 'late-root')
    const cl = clock()
    const w = W({ root, now: cl.now })
    assert.deepEqual([w.state().state, w.state().reason], ['no-root', 'missing'])
    cl.add(60_000)
    w.tick()
    assert.ok(!fs.existsSync(root), 'tick 不建根')
    assert.deepEqual([w.state().state, w.state().reason], ['no-root', 'missing'])
    fs.mkdirSync(root, { recursive: true })
    fs.writeFileSync(path.join(root, 'meta.json'), JSON.stringify(META))
    fs.writeFileSync(path.join(root, 'salt'), SALT_HEX + '\n')
    cl.add(30_000)
    w.tick()
    assert.equal(w.state().state, 'no-root', '离上次看不到一分钟')
    cl.add(30_000)
    w.tick()
    assert.equal(w.state().state, 'on')
    assert.ok(w.append('op', { ref: { layer: 'writer', action: 'x' } }) !== null)
  })
  test('root 是 null（没配根）：tick 不重开、什么都不碰', () => {
    const cl = clock()
    const w = W({ root: null, now: cl.now })
    cl.add(120_000)
    w.tick()
    assert.deepEqual([w.state().state, w.state().reason], ['no-root', null])
  })
})

// ================================================================ 序号

describe('序号', () => {
  test('新目录从 1 起；writer-start 的字段；close 写 writer-stop 和 seq.json', () => {
    const root = mkRoot('fresh')
    const w = W({ root, now: clock().now, version: 'test-1' })
    assert.equal(w.state().state, 'on')
    assert.equal(w.state().seqFrom, 'fresh')
    for (let i = 0; i < 3; i++) assert.equal(w.append('op', { ref: { layer: 'writer', action: 't' } }).lseq, i + 2)
    w.close('dispose')
    const { rows, bad, torn } = readAll(root)
    assert.equal(bad.length + torn.length, 0)
    assert.deepEqual(rows.map((r) => r.lseq), [1, 2, 3, 4, 5])
    assert.deepEqual(rows.map((r) => r.id), ['b1-1', 'b1-2', 'b1-3', 'b1-4', 'b1-5'])
    const s = rows[0].data
    assert.equal(rows[0].ref.action, 'writer-start')
    assert.equal(rows[0].ref.file, 'ledger-2026-11.jsonl')
    assert.deepEqual(Object.keys(s), ['pid', 'procStart', 'instance', 'version', 'coreVersion', 'schema', 'tzOffsetMin', 'seqFrom', 'lseqFrom', 'resume'])
    assert.equal(s.version, 'test-1')
    assert.equal(s.coreVersion, C.VERSION)
    assert.equal(s.lseqFrom, 0)
    assert.equal(rows[4].ref.action, 'writer-stop')
    assert.deepEqual(rows[4].data, { reason: 'dispose', written: 4, dropped: 0 })
    const seq = JSON.parse(fs.readFileSync(path.join(root, 'bridge', 'seq.json'), 'utf8'))
    assert.deepEqual([seq.schema, seq.writer, seq.epoch, seq.lseq], [1, 'bridge', 1, 5])
    assert.ok(!fs.existsSync(path.join(root, 'bridge', 'writer.lock')), 'close 放锁')
    assert.deepEqual([w.state().state, w.state().reason], ['off', 'closed'])
    assert.equal(w.append('op', {}), null)
  })
  test('重开从文件尾接着数', () => {
    const root = mkRoot('reopen')
    const a = W({ root, now: clock().now })
    a.append('op', {})
    a.close('x')
    const b = W({ root, now: clock().now })
    assert.equal(b.state().seqFrom, 'tail')
    b.append('op', {})
    b.close('x')
    const { rows } = readAll(root)
    assertContinuous(rows)
    assert.deepEqual(rows.map((r) => r.lseq), [1, 2, 3, 4, 5, 6])
    assert.equal(ops(rows, 'writer-start')[1].data.lseqFrom, 3)
  })
  test('跨月份连续：月份按 meta 的 tzOffsetMin 切，不按 UTC', () => {
    const root = mkRoot('month')
    const cl = clock('2026-11-30T14:59:59.000Z') // 东京 11-30 23:59:59
    const w = W({ root, now: cl.now })
    w.append('op', {})
    cl.set('2026-11-30T15:00:00.000Z') // 东京 12-01 00:00，UTC 还是 11 月
    assert.equal(C.localMonth(cl.t, 0), '2026-11')
    w.append('op', {})
    assert.equal(w.state().file, 'ledger-2026-12.jsonl')
    w.close('x')
    const b = W({ root, now: cl.now })
    b.append('op', {})
    b.close('x')
    const { rows, files } = readAll(root)
    assert.deepEqual(files.map((f) => f.name), ['ledger-2026-11.jsonl', 'ledger-2026-12.jsonl'])
    assertContinuous(rows)
    assert.equal(rows.length, 7)
  })
  test('最后一行是 200 KB 的完整行 → 接在它后面', () => {
    const root = mkRoot('big-complete')
    const lines = [1, 2, 3, 4].map((n) => craft(n))
    lines.push(craft(5, { data: { pad: 'a'.repeat(200_000) } }))
    writeLedger(root, 'ledger-2026-11.jsonl', lines)
    const w = W({ root, now: clock().now })
    assert.equal(w.state().seqFrom, 'tail')
    assert.equal(w.state().tornFixed, 0)
    w.close('x')
    const { rows, bad, torn } = readAll(root)
    assert.equal(bad.length + torn.length, 0)
    assertContinuous(rows)
    assert.deepEqual([rows.at(-2).lseq, rows.at(-2).ref.action], [6, 'writer-start'])
  })
  test('最后一行是 200 KB 的半行（截在汉字中间）→ 往前找到上一行、lseq 接上、隔离半行', () => {
    const root = mkRoot('big-torn')
    const lines = [1, 2, 3, 4, 5].map((n) => craft(n))
    const file = writeLedger(root, 'ledger-2026-11.jsonl', lines)
    const before = fs.statSync(file).size
    const half = Buffer.from('{"schema":1,"pad":"' + '汉'.repeat(70_000), 'utf8')
    const cut = half.subarray(0, half.length - 1) // 半个汉字
    fs.appendFileSync(file, cut)
    const w = W({ root, now: clock().now })
    assert.equal(w.state().tornFixed, 1)
    w.close('x')
    const { rows, bad, torn } = readAll(root)
    assert.equal(torn.length, 0)
    assert.equal(bad.length, 1, '只有那一段半行是坏行')
    assert.equal(bad[0].offset, before)
    assertContinuous(rows)
    const tt = ops(rows, 'torn-tail')[0]
    assert.deepEqual(tt.data, { offset: before, length: cut.length })
    assert.equal(tt.lseq, 6)
    assert.equal(ops(rows, 'writer-start')[0].lseq, 7, 'torn-tail 先于 writer-start')
    assert.equal(fs.readFileSync(file)[before + cut.length], 0x0a, '半行后面补了 \\n')
  })
  test('新月份的空文件 → 往前一卷找', () => {
    const root = mkRoot('empty-month')
    writeLedger(root, 'ledger-2026-11.jsonl', [1, 2, 3, 4, 5].map((n) => craft(n)))
    writeLedger(root, 'ledger-2026-12.jsonl', [])
    const t = C.tailSeq(path.join(root, 'bridge'))
    assert.deepEqual(t, { lseq: 5, file: 'ledger-2026-11.jsonl', from: 'tail' })
    const w = W({ root, now: clock('2026-12-01T01:00:00.000Z').now })
    w.close('x')
    const { rows } = readAll(root)
    assertContinuous(rows)
    assert.equal(fs.readFileSync(path.join(root, 'bridge', 'ledger-2026-12.jsonl'), 'utf8').split('\n')[0].includes('"lseq":6'), true)
  })
  test('第 2 卷 -p002 按数字排；不认的名字（老的 .2.jsonl）不读', () => {
    const root = mkRoot('parts')
    writeLedger(root, 'ledger-2026-11.jsonl', [1, 2, 3].map((n) => craft(n)))
    writeLedger(root, 'ledger-2026-11-p002.jsonl', [4, 5, 6].map((n) => craft(n)))
    writeLedger(root, 'ledger-2026-11-p010.jsonl', [7, 8].map((n) => craft(n)))
    writeLedger(root, 'ledger-2026-11.2.jsonl', [craft(999)])
    writeLedger(root, 'ledger-2026-10.jsonl', [craft(500)]) // 更早的月份：不看
    const dir = path.join(root, 'bridge')
    assert.deepEqual(C.listLedgerFiles(dir).map((f) => f.name), ['ledger-2026-10.jsonl', 'ledger-2026-11.jsonl', 'ledger-2026-11-p002.jsonl', 'ledger-2026-11-p010.jsonl'])
    assert.deepEqual(C.listLedgerFiles(dir).map((f) => f.part), [1, 1, 2, 10])
    assert.deepEqual(C.tailSeq(dir), { lseq: 8, file: 'ledger-2026-11-p010.jsonl', from: 'tail' })
    const w = W({ root, now: clock().now })
    assert.equal(w.state().file, 'ledger-2026-11-p010.jsonl', '往最新一卷追加')
    w.close('x')
    const r = C.readRows(path.join(dir, 'ledger-2026-11-p010.jsonl'))
    assert.deepEqual(r.rows.map((x) => x.lseq), [7, 8, 9, 10])
  })
  test('seq.json 比文件尾大（模拟删了文件）→ 用它；写者、纪元不对的不认', () => {
    const root = mkRoot('ckpt')
    writeLedger(root, 'ledger-2026-11.jsonl', [1, 2, 3, 4, 5].map((n) => craft(n)))
    fs.writeFileSync(path.join(root, 'bridge', 'seq.json'), JSON.stringify({ schema: 1, writer: 'bridge', epoch: 1, lseq: 300, at: T0 }))
    const w = W({ root, now: clock().now })
    assert.equal(w.state().seqFrom, 'ckpt')
    assert.equal(w.state().lseq, 301)
    w.close('x')
    const root3 = mkRoot('ckpt-small')
    writeLedger(root3, 'ledger-2026-11.jsonl', [1, 2, 3, 4, 5].map((n) => craft(n)))
    fs.writeFileSync(path.join(root3, 'bridge', 'seq.json'), JSON.stringify({ schema: 1, writer: 'bridge', epoch: 1, lseq: 3, at: T0 }))
    const w3 = W({ root: root3, now: clock().now })
    assert.deepEqual([w3.state().seqFrom, w3.state().lseq], ['tail', 6], '文件尾比 seq.json 大 → 用文件尾')
    w3.close('x')
    const root2 = mkRoot('ckpt-bad')
    writeLedger(root2, 'ledger-2026-11.jsonl', [1, 2, 3, 4, 5].map((n) => craft(n)))
    for (const sj of [{ schema: 1, writer: 'plugin', epoch: 1, lseq: 300 }, { schema: 1, writer: 'bridge', epoch: 2, lseq: 300 }, { schema: 1, writer: 'bridge', epoch: 1, lseq: -3 }]) {
      fs.writeFileSync(path.join(root2, 'bridge', 'seq.json'), JSON.stringify(sj))
      const w2 = W({ root: root2, now: clock().now })
      assert.equal(w2.state().seqFrom, 'tail', JSON.stringify(sj))
      w2.close('x')
    }
    const { rows } = readAll(root2)
    assertContinuous(rows)
  })
  test('倒读 2 MiB 里没有完整行（外来的 3 MiB 半行）→ 整卷读找到', () => {
    const root = mkRoot('foreign-torn')
    const file = writeLedger(root, 'ledger-2026-11.jsonl', [1, 2, 3, 4].map((n) => craft(n)))
    fs.appendFileSync(file, Buffer.alloc(3 * 1024 * 1024, 'Z'))
    assert.deepEqual(C.tailSeq(path.join(root, 'bridge')), { lseq: 4, file: 'ledger-2026-11.jsonl', from: 'scan' })
    const w = W({ root, now: clock().now })
    assert.equal(w.state().seqFrom, 'scan')
    w.close('x')
    const { rows, bad } = readAll(root)
    assertContinuous(rows)
    assert.deepEqual(ops(rows, 'torn-tail')[0].data, { offset: null, length: null }, '倒读范围里找不到半行起点')
    assert.equal(bad.length, 1)
    assert.equal(bad[0].reason, 'too-long')
  })
  test('外来的 3 MiB 怪行带着 \\n → 也是整卷读、不补', () => {
    const root = mkRoot('foreign-line')
    const file = writeLedger(root, 'ledger-2026-11.jsonl', [1, 2, 3, 4].map((n) => craft(n)))
    fs.appendFileSync(file, Buffer.concat([Buffer.alloc(3 * 1024 * 1024, 'Z'), Buffer.from('\n')]))
    const w = W({ root, now: clock().now })
    assert.equal(w.state().seqFrom, 'scan')
    assert.equal(w.state().tornFixed, 0)
    w.close('x')
    assertContinuous(readAll(root).rows)
  })
  test('读盘出错 → error/seq-read、不写、不从 0 起；好了以后每分钟重试接上', () => {
    const root = mkRoot('seq-read')
    const file = writeLedger(root, 'ledger-2026-11.jsonl', [1, 2, 3, 4, 5].map((n) => craft(n)))
    const size0 = fs.statSync(file).size
    const F = makeFs()
    F.hooks.readSync = (fd, p, a) => { if (isLedger(p)) throw err('EIO'); return fs.readSync(fd, ...a) }
    const cl = clock()
    const w = W({ root, now: cl.now, fs: F })
    assert.deepEqual([w.state().state, w.state().reason], ['error', 'seq-read'])
    assert.equal(w.state().errors.EIO, 1)
    assert.equal(w.append('op', {}), null)
    assert.equal(fs.statSync(file).size, size0, '一个字节都没写')
    delete F.hooks.readSync
    cl.add(30_000)
    w.tick()
    assert.equal(w.state().state, 'error', '不到一分钟不重试')
    cl.add(30_000)
    w.tick()
    assert.equal(w.state().state, 'on')
    w.close('x')
    const { rows } = readAll(root)
    assertContinuous(rows)
    assert.equal(ops(rows, 'writer-start')[0].lseq, 6)
  })
  test('tailSeq：目录不在 → none；只有空文件 → none；列目录出错 → error', () => {
    assert.deepEqual(C.tailSeq(path.join(TMP, 'no-such-dir')), { lseq: 0, file: null, from: 'none' })
    const root = mkRoot('only-empty')
    writeLedger(root, 'ledger-2026-11.jsonl', [])
    assert.deepEqual(C.tailSeq(path.join(root, 'bridge')), { lseq: 0, file: null, from: 'none' })
    const F = makeFs()
    F.readdirSync = () => { throw err('EACCES') }
    assert.deepEqual(C.tailSeq(path.join(root, 'bridge'), { fs: F }), { error: 'EACCES' })
  })
  test('seq.json 每 seqEvery 个写一次', () => {
    const root = mkRoot('seqevery')
    const w = W({ root, now: clock().now, limits: { seqEvery: 4 } })
    const seqOf = () => C.readJson(path.join(root, 'bridge', 'seq.json'))?.lseq ?? null
    w.append('op', {})
    w.append('op', {})
    assert.equal(seqOf(), null, '还没满 4 个')
    w.append('op', {}) // writer-start + 3 = 4
    assert.equal(seqOf(), 4)
    for (let i = 0; i < 4; i++) w.append('op', {})
    assert.equal(seqOf(), 8)
    w.close('x')
    assert.equal(seqOf(), 9)
  })
})

// ================================================================ 半行隔离

describe('半行隔离', () => {
  test('尾巴是完整行时不补', () => {
    const root = mkRoot('tail-ok')
    const file = writeLedger(root, 'ledger-2026-11.jsonl', [1, 2, 3].map((n) => craft(n)))
    const w = W({ root, now: clock().now })
    assert.equal(w.state().tornFixed, 0)
    w.close('x')
    assert.ok(!fs.readFileSync(file, 'utf8').includes('\n\n'))
    assert.equal(ops(readAll(root).rows, 'torn-tail').length, 0)
  })
  test('写到一半 ENOSPC → 退避以后重开 fd，先看尾字节、补 \\n、记 torn-tail，那一行完整写出', () => {
    const root = mkRoot('reopen-torn')
    const F = makeFs()
    const cl = clock()
    const w = W({ root, now: cl.now, fs: F })
    const file = path.join(root, 'bridge', 'ledger-2026-11.jsonl')
    const sizeBefore = fs.statSync(file).size
    let half = 0
    F.hooks.writeSync = (fd, p, a) => {
      if (!isLedger(p)) return fs.writeSync(fd, ...a)
      const buf = a[0]
      half = Math.floor(buf.length / 2)
      fs.writeSync(fd, buf, 0, half)
      throw err('ENOSPC')
    }
    const r = w.append('utterance', { ref: { layer: 'route' }, status: 'received' })
    assert.ok(r && r.lseq === 2, 'append 不抛，照样给编号')
    assert.equal(w.state().errors.ENOSPC, 1)
    assert.equal(w.state().buffered, 1)
    assert.equal(w.state().lastError.code, 'ENOSPC')
    delete F.hooks.writeSync
    cl.add(29_000)
    w.tick()
    assert.equal(w.state().buffered, 1, '退避期内不碰盘')
    cl.add(1_000)
    w.tick()
    assert.equal(w.state().buffered, 0)
    assert.equal(w.state().tornFixed, 1)
    w.close('x')
    const { rows, bad } = readAll(root)
    assert.equal(bad.length, 1, '半截单独成一行坏行，没和下一行粘起来')
    assert.equal(bad[0].offset, sizeBefore)
    assertContinuous(rows)
    assert.equal(rows[1].lseq, 2)
    assert.equal(rows[1].kind, 'utterance')
    assert.deepEqual(ops(rows, 'torn-tail')[0].data, { offset: sizeBefore, length: half })
  })
  test('短写（writeSync 回的数比 buf 短）→ ESHORT、那一行回到缓冲最前、重开时隔离半截、后来的行排在后面', () => {
    const root = mkRoot('short')
    const F = makeFs()
    const cl = clock()
    const w = W({ root, now: cl.now, fs: F })
    let shorted = false
    F.hooks.writeSync = (fd, p, a) => {
      if (!isLedger(p) || shorted) return fs.writeSync(fd, ...a)
      shorted = true
      return fs.writeSync(fd, a[0], 0, 7) // 只写 7 个字节，不抛
    }
    const x = w.append('op', { ref: { layer: 'writer', action: 'x' } })
    assert.equal(w.state().errors.ESHORT, 1)
    const y = w.append('op', { ref: { layer: 'writer', action: 'y' } })
    const z = w.append('op', { ref: { layer: 'writer', action: 'z' } })
    assert.equal(w.state().buffered, 3)
    cl.add(30_000)
    w.flush()
    assert.equal(w.state().buffered, 0)
    w.close('x')
    const { rows, bad } = readAll(root)
    assert.equal(bad.length, 1)
    assertContinuous(rows)
    assert.deepEqual(rows.slice(1, 4).map((r) => r.id), [x.id, y.id, z.id])
    assert.equal(ops(rows, 'torn-tail')[0].data.length, 7)
  })
  test('flush 在退避期内什么都不做', () => {
    const root = mkRoot('flush-backoff')
    const F = makeFs()
    const cl = clock()
    const w = W({ root, now: cl.now, fs: F })
    F.hooks.writeSync = (fd, p, a) => { if (isLedger(p)) throw err('EBUSY'); return fs.writeSync(fd, ...a) }
    w.append('op', {})
    const calls = F.calls.ledgerWrite
    delete F.hooks.writeSync
    w.flush()
    assert.equal(F.calls.ledgerWrite, calls)
    assert.equal(w.state().buffered, 1)
  })
})

// ================================================================ 先写临时再改名

describe('writeJsonAtomic / readJson', () => {
  const dir = path.join(TMP, 'atomic')
  fs.mkdirSync(dir, { recursive: true })
  const target = path.join(dir, 'state.json')
  const tmps = () => fs.readdirSync(dir).filter((n) => n.includes('.tmp-'))
  test('正常写', () => {
    assert.equal(C.writeJsonAtomic(target, { a: 1 }), true)
    assert.deepEqual(C.readJson(target), { a: 1 })
    assert.deepEqual(tmps(), [])
  })
  test('写 tmp 中途抛错 → 旧文件原样、tmp 删掉、回 false', () => {
    const F = makeFs()
    F.hooks.writeFileSync = (a) => { fs.writeFileSync(a[0], '{"half'); throw err('ENOSPC') }
    assert.equal(C.writeJsonAtomic(target, { a: 2 }, { fs: F }), false)
    assert.deepEqual(C.readJson(target), { a: 1 })
    assert.deepEqual(tmps(), [])
  })
  test('改名失败 → 回 false、不抛、tmp 删掉', () => {
    const F = makeFs()
    F.hooks.renameSync = () => { throw err('EPERM') }
    assert.equal(C.writeJsonAtomic(target, { a: 3 }, { fs: F }), false)
    assert.deepEqual(C.readJson(target), { a: 1 })
    assert.deepEqual(tmps(), [])
  })
  test('readJson：BOM 去掉；数组、坏 JSON、不在 → null', () => {
    fs.writeFileSync(path.join(dir, 'bom.json'), '\ufeff{"b":1}')
    assert.deepEqual(C.readJson(path.join(dir, 'bom.json')), { b: 1 })
    fs.writeFileSync(path.join(dir, 'arr.json'), '[1]')
    assert.equal(C.readJson(path.join(dir, 'arr.json')), null)
    fs.writeFileSync(path.join(dir, 'bad.json'), '{')
    assert.equal(C.readJson(path.join(dir, 'bad.json')), null)
    assert.equal(C.readJson(path.join(dir, 'missing.json')), null)
  })
  test('readConfig：缺 / 坏 → 默认值、bad；正常的照读', () => {
    const r1 = mkRoot('cfg-missing')
    assert.deepEqual(C.readConfig(r1), { config: { schema: 1, dailyInputLimit: null, prices: {} }, bad: true })
    const r2 = mkRoot('cfg-ok')
    fs.writeFileSync(path.join(r2, 'config.json'), JSON.stringify({ schema: 1, dailyInputLimit: null, prices: {} }))
    assert.deepEqual(C.readConfig(r2), { config: { schema: 1, dailyInputLimit: null, prices: {} }, bad: false })
    fs.writeFileSync(path.join(r2, 'config.json'), JSON.stringify({ schema: 1, dailyInputLimit: 5000000, prices: { 'anthropic/claude-opus-5-5': { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, currency: 'USD', per: 1000000 } } }))
    assert.equal(C.readConfig(r2).config.dailyInputLimit, 5000000)
    assert.equal(C.readConfig(r2).bad, false)
    for (const bad of ['{', JSON.stringify({ schema: 2 }), JSON.stringify({ schema: 1, dailyInputLimit: 'x' }), JSON.stringify({ schema: 1, prices: [] }), JSON.stringify({ schema: 1, prices: { a: 1 } })]) {
      fs.writeFileSync(path.join(r2, 'config.json'), bad)
      assert.equal(C.readConfig(r2).bad, true, bad)
      assert.deepEqual(C.readConfig(r2).config, { schema: 1, dailyInputLimit: null, prices: {} })
    }
  })
})

// ================================================================ 磁盘满（ENOSPC）

describe('磁盘满：只计数、不抛；缓冲按字节和行数封顶', () => {
  test('ENOSPC → 不抛、计数、退避 30 秒不碰盘；缓冲按字节封顶先丢请求清单；空间回来按序冲出、补 op/dropped、缺口正好是丢的', () => {
    const root = mkRoot('enospc')
    const F = makeFs()
    const cl = clock()
    const w = W({ root, now: cl.now, fs: F, limits: { bufferBytes: 4096, bufferRows: 100 } })
    assert.equal(w.state().state, 'on')
    let full = true
    F.hooks.writeSync = (fd, p, a) => { if (isLedger(p) && full) throw err('ENOSPC'); return fs.writeSync(fd, ...a) }
    const pad = 'm'.repeat(600)
    const ids = []
    ids.push(w.append('utterance', { ref: { layer: 'route' } }))
    const callsAfterFirst = F.calls.ledgerWrite
    for (let i = 0; i < 6; i++) ids.push(w.append('request-manifest', { ref: { layer: 'bridge', rid: 'fq-a-b-' + (i + 1) }, data: { pad } }))
    ids.push(w.append('utterance', { ref: { layer: 'route' } }))
    ids.push(w.append('delivery', { ref: { layer: 'out' } }))
    assert.ok(ids.every((r) => r && typeof r.id === 'string'), 'append 都回了编号')
    assert.equal(F.calls.ledgerWrite, callsAfterFirst, '退避期内一次都没碰盘')
    const st = w.state()
    assert.equal(st.errors.ENOSPC, 1)
    assert.ok(st.bufferedBytes <= 4096)
    assert.ok(st.dropped > 0)
    assert.deepEqual(Object.keys(st.droppedByKind), ['request-manifest'], '先丢请求清单行')
    full = false
    cl.add(30_000)
    w.tick()
    assert.equal(w.state().buffered, 0)
    w.close('x')
    const { rows, bad } = readAll(root)
    assert.equal(bad.length, 0)
    const inFile = new Set(rows.map((r) => r.lseq))
    const missing = ids.filter((r) => !inFile.has(r.lseq)).map((r) => r.lseq)
    assert.equal(missing.length, st.dropped)
    const dr = ops(rows, 'dropped')
    assert.equal(dr.length, 1)
    assert.equal(dr[0].data.count, missing.length)
    assert.deepEqual(dr[0].data.byKind, { 'request-manifest': missing.length })
    assert.equal(dr[0].data.firstLseq, Math.min(...missing))
    assert.equal(dr[0].data.lastLseq, Math.max(...missing))
    for (let i = 1; i < rows.length; i++) assert.ok(rows[i].lseq > rows[i - 1].lseq, '文件里 lseq 递增')
    // 两条 utterance 和 delivery 都在
    for (const r of [ids[0], ids[7], ids[8]]) assert.ok(inFile.has(r.lseq))
    // 对账看得到缺口、而且被 op/dropped 解释
    const rec = C.reconcile({ bridgeRows: rows })
    assert.equal(rec.counts['seq-gap'], 0)
    assert.equal(rec.counts['seq-gap:dropped'], missing.length)
  })
  test('退避期内 seq.json 也不写，冲完缓冲再补', () => {
    const root = mkRoot('seq-backoff')
    const F = makeFs()
    const cl = clock()
    const w = W({ root, now: cl.now, fs: F, limits: { seqEvery: 2 } })
    let seqWrites = 0
    F.hooks.writeFileSync = (a) => { if (String(a[0]).includes('seq.json')) seqWrites++; return fs.writeFileSync(...a) }
    F.hooks.writeSync = (fd, p, a) => { if (isLedger(p)) throw err('ENOSPC'); return fs.writeSync(fd, ...a) }
    w.append('op', {}) // 这一次失败、进退避
    const base = seqWrites
    for (let i = 0; i < 8; i++) w.append('op', {})
    assert.equal(seqWrites, base, '退避期内一次都没写 seq.json')
    assert.equal(w.state().errors.ENOSPC, 1)
    delete F.hooks.writeSync
    cl.add(30_000)
    w.tick()
    assert.equal(seqWrites, base + 1)
    assert.equal(C.readJson(path.join(root, 'bridge', 'seq.json')).lseq, w.state().lseq)
  })
  test('没有请求清单可丢时丢最老的任意行（按行数封顶）', () => {
    const root = mkRoot('rows-cap')
    const F = makeFs()
    const cl = clock()
    const w = W({ root, now: cl.now, fs: F, limits: { bufferRows: 3 } })
    F.hooks.writeSync = (fd, p, a) => { if (isLedger(p)) throw err('ENOSPC'); return fs.writeSync(fd, ...a) }
    const got = [1, 2, 3, 4, 5].map(() => w.append('utterance', { ref: { layer: 'route' } }))
    assert.equal(w.state().buffered, 3)
    assert.deepEqual(w.state().droppedByKind, { utterance: 2 })
    delete F.hooks.writeSync
    cl.add(30_000)
    w.tick()
    w.close('x')
    const lseqs = readAll(root).rows.map((r) => r.lseq)
    assert.ok(!lseqs.includes(got[0].lseq) && !lseqs.includes(got[1].lseq), '最老的两行丢了')
    assert.ok(lseqs.includes(got[4].lseq))
  })
  test('EROFS、EACCES、EBUSY 也一样只计数', () => {
    for (const code of ['EROFS', 'EACCES', 'EBUSY']) {
      const root = mkRoot('code-' + code)
      const F = makeFs()
      const w = W({ root, now: clock().now, fs: F })
      F.hooks.writeSync = (fd, p, a) => { if (isLedger(p)) throw err(code); return fs.writeSync(fd, ...a) }
      assert.doesNotThrow(() => w.append('op', {}))
      assert.equal(w.state().errors[code], 1)
      assert.equal(w.state().state, 'on')
    }
    const root = mkRoot('code-none')
    const F = makeFs()
    const w = W({ root, now: clock().now, fs: F })
    F.hooks.writeSync = (fd, p, a) => { if (isLedger(p)) throw new Error('no code'); return fs.writeSync(fd, ...a) }
    w.append('op', {})
    assert.equal(w.state().errors.EUNKNOWN, 1)
  })
})

// ================================================================ 只读

describe('只读文件和只读根：只计数、不抛、不去改属性', () => {
  test('当月文件设了只读属性 → EPERM/EACCES 计数、不抛、属性不动；去掉只读后接上', { skip: typeof process.getuid === 'function' && process.getuid() === 0 }, () => {
    const root = mkRoot('readonly')
    const a = W({ root, now: clock().now })
    a.append('op', {})
    a.close('x')
    const file = path.join(root, 'bridge', 'ledger-2026-11.jsonl')
    const before = fs.readFileSync(file)
    fs.chmodSync(file, 0o444)
    readOnlyFiles.push(file)
    const cl = clock()
    const w = W({ root, now: cl.now })
    let r
    assert.doesNotThrow(() => { r = w.append('op', {}) })
    assert.ok(r && r.id, '行进缓冲、照样给编号')
    const st = w.state()
    assert.ok((st.errors.EPERM ?? 0) + (st.errors.EACCES ?? 0) >= 1, JSON.stringify(st.errors))
    assert.equal(st.state, 'on')
    assert.equal(fs.statSync(file).mode & 0o200, 0, '只读属性还在')
    assert.deepEqual(fs.readFileSync(file), before)
    fs.chmodSync(file, 0o666)
    cl.add(30_000)
    w.tick()
    assert.equal(w.state().buffered, 0)
    w.close('x')
    assertContinuous(readAll(root).rows)
  })
  test('根目录只读（建不了写者目录）→ error/mkdir；好了以后每分钟重试', () => {
    const root = mkRoot('ro-root')
    const F = makeFs()
    F.hooks.mkdirSync = () => { throw err('EROFS') }
    const cl = clock()
    const w = W({ root, now: cl.now, fs: F })
    assert.deepEqual([w.state().state, w.state().reason], ['error', 'mkdir'])
    assert.equal(w.state().errors.EROFS, 1)
    assert.ok(!fs.existsSync(path.join(root, 'bridge')))
    delete F.hooks.mkdirSync
    cl.add(60_000)
    w.tick()
    assert.equal(w.state().state, 'on')
  })
})

// ================================================================ 锁

describe('锁', () => {
  const lockOf = (root, writer = 'bridge') => C.readJson(path.join(root, writer, 'writer.lock'))
  const putLock = (root, body) => {
    fs.mkdirSync(path.join(root, 'bridge'), { recursive: true })
    fs.writeFileSync(path.join(root, 'bridge', 'writer.lock'), typeof body === 'string' ? body : JSON.stringify({ schema: 1, writer: 'bridge', procStart: T0, ...body }))
  }
  const stales = (root) => fs.readdirSync(path.join(root, 'bridge')).filter((n) => n.startsWith('writer.lock.stale-'))

  test('锁的内容：随机 instance、本进程启动时刻、pid', () => {
    const r1 = mkRoot('lock-a')
    const r2 = mkRoot('lock-b')
    const a = W({ root: r1, now: clock().now })
    const b = W({ root: r2, now: clock().now })
    const la = lockOf(r1)
    const lb = lockOf(r2)
    assert.match(la.instance, /^[0-9a-f]{16}$/)
    assert.notEqual(la.instance, lb.instance)
    assert.equal(la.pid, process.pid)
    assert.equal(la.procStart, C.procStartIso())
    assert.ok(Date.parse(la.procStart) <= Date.now())
    assert.deepEqual([la.schema, la.writer, la.at], [1, 'bridge', T0])
    assert.match(C.randomInstance(), /^[0-9a-f]{16}$/)
    assert.notEqual(C.randomInstance(), C.randomInstance())
    a.close('x')
    b.close('x')
  })
  test('同进程第二个写者 → locked；locked 每分钟重试，第一个 close 以后接上、lseq 接着数', () => {
    const root = mkRoot('lock-second')
    const cl = clock()
    const a = W({ root, now: cl.now })
    const b = W({ root, now: cl.now })
    assert.deepEqual([b.state().state, b.state().reason], ['locked', 'held'])
    assert.equal(b.append('op', {}), null)
    assert.equal(b.state().skipped.locked, 1)
    a.append('op', {})
    a.close('x')
    cl.add(30_000)
    b.tick()
    assert.equal(b.state().state, 'locked', '半分钟不重试')
    cl.add(30_000)
    b.tick()
    assert.equal(b.state().state, 'on')
    b.close('x')
    assertContinuous(readAll(root).rows)
  })
  test('旧实例 close 了但锁没删掉 → 接管（same-proc-closed）；锁里 pid 是自己、instance 不认得 → 也接管', () => {
    const root = mkRoot('lock-sameproc')
    const F = makeFs()
    F.hooks.unlinkSync = (a) => { if (String(a[0]).endsWith('writer.lock')) throw err('EBUSY'); return fs.unlinkSync(...a) }
    const a = W({ root, now: clock().now, fs: F })
    const ia = lockOf(root).instance
    a.close('x')
    assert.ok(fs.existsSync(path.join(root, 'bridge', 'writer.lock')), '锁没删掉')
    const b = W({ root, now: clock().now })
    assert.equal(b.state().state, 'on')
    assert.equal(b.state().lockTakeovers, 1)
    assert.equal(stales(root).length, 1)
    b.close('x')
    const tk = ops(readAll(root).rows, 'lock-takeover')
    assert.deepEqual(tk[0].data, { prevPid: process.pid, prevInstance: ia, prevAt: T0, why: 'same-proc-closed' })
    const root2 = mkRoot('lock-sameproc2')
    putLock(root2, { pid: process.pid, instance: 'deadbeefdeadbeef', at: T0 })
    const c = W({ root: root2, now: clock().now })
    assert.equal(c.state().state, 'on')
    c.close('x')
    assert.equal(ops(readAll(root2).rows, 'lock-takeover')[0].data.why, 'same-proc-closed')
  })
  test('锁里的 pid 不在了 → 接管（dead）、旧锁改名留着、记 op/lock-takeover（排在 writer-start 后面）', async () => {
    const dead = await deadPid()
    const root = mkRoot('lock-dead')
    putLock(root, { pid: dead, instance: 'aaaaaaaaaaaaaaaa', at: T0 })
    const w = W({ root, now: clock().now })
    assert.equal(w.state().state, 'on')
    assert.equal(stales(root).length, 1)
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'bridge', stales(root)[0]), 'utf8')).pid, dead)
    w.close('x')
    const { rows } = readAll(root)
    assert.deepEqual(rows.slice(0, 2).map((r) => r.ref.action), ['writer-start', 'lock-takeover'])
    assert.deepEqual(rows[1].data, { prevPid: dead, prevInstance: 'aaaaaaaaaaaaaaaa', prevAt: T0, why: 'dead' })
    assert.equal(rows[1].status, 'taken')
  })
  test('pid 在、at 过期（租约调成 200 ms）→ 接管（expired）', async () => {
    const alive = await spawnAlive()
    const root = mkRoot('lock-expired')
    const cl = clock()
    putLock(root, { pid: alive, instance: 'bbbbbbbbbbbbbbbb', at: C.isoOf(cl.t - 1000) })
    const w = W({ root, now: cl.now, limits: { leaseMs: 200 } })
    assert.equal(w.state().state, 'on')
    w.close('x')
    assert.equal(ops(readAll(root).rows, 'lock-takeover')[0].data.why, 'expired')
  })
  test('pid 在（模拟被复用）、at 新鲜 → locked；租约过期以后的那次重试接管', async () => {
    const alive = await spawnAlive()
    const root = mkRoot('lock-reused')
    const cl = clock()
    putLock(root, { pid: alive, instance: 'cccccccccccccccc', at: C.isoOf(cl.t) })
    const w = W({ root, now: cl.now })
    assert.deepEqual([w.state().state, w.state().reason], ['locked', 'held'])
    cl.add(60_000)
    w.tick()
    assert.equal(w.state().state, 'locked', '一分钟时租约还没过')
    cl.add(4 * 60_000 + 1)
    w.tick()
    assert.equal(w.state().state, 'on', '过了 5 分钟那次重试接管')
    w.close('x')
    assert.equal(ops(readAll(root).rows, 'lock-takeover')[0].data.why, 'expired')
  })
  test('kill 抛 EPERM → 当活着（不抢）；不抛了以后照常判死', async () => {
    const dead = await deadPid()
    const root = mkRoot('lock-eperm')
    const cl = clock()
    putLock(root, { pid: dead, instance: 'dddddddddddddddd', at: C.isoOf(cl.t) })
    const orig = process.kill
    process.kill = function (pid, sig) {
      if (pid === dead) throw err('EPERM')
      return orig.call(process, pid, sig)
    }
    let w
    try {
      w = W({ root, now: cl.now })
      assert.deepEqual([w.state().state, w.state().reason], ['locked', 'held'])
    } finally {
      process.kill = orig
    }
    cl.add(60_000)
    w.tick()
    assert.equal(w.state().state, 'on')
    w.close('x')
  })
  test('续租先核所有权：锁里是别人的 instance → 停写、lock-lost、不写行、不把锁盖回去；close 只删自己的锁', async () => {
    const dead = await deadPid()
    const root = mkRoot('lock-lost')
    const cl = clock()
    const a = W({ root, now: cl.now, pid: dead }) // 模拟一个睡过了头的旧进程
    a.append('op', {})
    const b = W({ root, now: cl.now }) // 认为 a 死了，接管
    assert.equal(b.state().state, 'on')
    const ib = lockOf(root).instance
    const file = path.join(root, 'bridge', 'ledger-2026-11.jsonl')
    const size = fs.statSync(file).size
    cl.add(60_000)
    a.tick() // a 醒来续租：先读回，发现不是自己的
    assert.deepEqual([a.state().state, a.state().reason], ['locked', 'lock-lost'])
    assert.equal(a.state().lockLost, 1)
    assert.equal(a.append('op', {}), null)
    assert.equal(fs.statSync(file).size, size, 'a 一行都没再写')
    assert.equal(lockOf(root).instance, ib, '锁还是 b 的')
    a.close('x')
    assert.equal(lockOf(root).instance, ib, 'a close 不删 b 的锁')
    b.tick() // b 续租：at 更新
    assert.equal(lockOf(root).at, C.isoOf(cl.t))
    b.close('x')
    assert.ok(!fs.existsSync(path.join(root, 'bridge', 'writer.lock')))
    assertContinuous(readAll(root).rows)
  })
  test('锁读不出来：修改时间新 → locked；早于租约 → 接管（unreadable）', () => {
    const root = mkRoot('lock-garbage')
    putLock(root, '{garbage')
    const cl = clock(Date.now())
    const w = W({ root, now: cl.now })
    assert.deepEqual([w.state().state, w.state().reason], ['locked', 'held'])
    const old = new Date(Date.now() - 10 * 60_000)
    fs.utimesSync(path.join(root, 'bridge', 'writer.lock'), old, old)
    cl.add(60_000)
    w.tick()
    assert.equal(w.state().state, 'on')
    w.close('x')
    assert.deepEqual(ops(readAll(root).rows, 'lock-takeover')[0].data, { prevPid: null, prevInstance: null, prevAt: null, why: 'unreadable' })
  })
  test('改名失败（接管不了）→ locked/held', async () => {
    const dead = await deadPid()
    const root = mkRoot('lock-rename-fail')
    putLock(root, { pid: dead, instance: 'eeeeeeeeeeeeeeee', at: T0 })
    const F = makeFs()
    F.hooks.renameSync = () => { throw err('EPERM') }
    const w = W({ root, now: clock().now, fs: F })
    assert.deepEqual([w.state().state, w.state().reason], ['locked', 'held'])
  })
  test('SYM.liveWriters 是全进程共享的 Map', () => {
    const m = globalThis[C.SYM.liveWriters]
    assert.ok(m instanceof Map)
    assert.ok([...m.values()].every((v) => /^[0-9a-f]{16}$/.test(v.instance) && typeof v.closed === 'boolean'))
  })
})

// ================================================================ 分卷

describe('分卷', () => {
  test('超过尺寸上限接 -p002、-p003，lseq 不归零；重开往最新一卷追加', () => {
    const root = mkRoot('part-roll')
    const L = { partMax: 2048 }
    const w = W({ root, now: clock().now, limits: L })
    for (let i = 0; i < 30; i++) w.append('op', { ref: { layer: 'writer', action: 'fill' }, data: { pad: 'p'.repeat(120) } })
    w.close('x')
    const files = C.listLedgerFiles(path.join(root, 'bridge'))
    assert.ok(files.length >= 3)
    assert.equal(files[0].name, 'ledger-2026-11.jsonl')
    assert.equal(files[1].name, 'ledger-2026-11-p002.jsonl')
    assert.equal(files[2].name, 'ledger-2026-11-p003.jsonl')
    for (const f of files.slice(0, -1)) assert.ok(f.size >= 2048)
    const last = files.at(-1)
    const b = W({ root, now: clock().now, limits: L })
    assert.equal(b.state().file, last.size >= 2048 ? last.name.replace(/(-p(\d{3}))?\.jsonl$/, (m, a, n) => `-p${String((n ? Number(n) : 1) + 1).padStart(3, '0')}.jsonl`) : last.name)
    b.close('x')
    assertContinuous(readAll(root).rows)
  })
})

// ================================================================ append 的行

describe('append 拼出来的行', () => {
  test('字段只认那几个、键的顺序固定、缺的按默认值；kind 不认 → EBADKIND', () => {
    const root = mkRoot('row-shape')
    const cl = clock()
    const w = W({ root, now: cl.now })
    const r = w.append('utterance', { ref: { layer: 'route', rpcId: 'sys-im-qq-1-1-a' }, secret: SENTINELS[0], readers: ['owner', 'fish', 'owner'], derivedFrom: ['b1-1', 5], learnedAt: '2026-11-20T02:00:00.000Z' })
    assert.equal(w.append('nonsense', {}), null)
    assert.equal(w.state().errors.EBADKIND, 1)
    w.close('x')
    const row = readAll(root).rows.find((x) => x.id === r.id)
    assert.deepEqual(Object.keys(row), ['schema', 'writer', 'epoch', 'lseq', 'id', 'kind', 'ref', 'data', 'author', 'relayer', 'readers', 'readersBy', 'occurredAt', 'learnedAt', 'derivedFrom', 'supersedes', 'status', 'hash', 'size'])
    assert.deepEqual(row.readers, ['fish', 'owner'])
    assert.equal(row.readersBy, 'n/a')
    assert.deepEqual(row.derivedFrom, ['b1-1'])
    assert.equal(row.supersedes, null)
    assert.equal(row.learnedAt, '2026-11-20T02:00:00.000Z')
    assert.equal(row.data, null)
    assert.ok(!JSON.stringify(row).includes(SENTINELS[0]))
  })
  test('请求清单超过 rowMax → 从前往后丢 add、标 truncated；别的 kind 超了 → 丢这一行、不留缺口', () => {
    const root = mkRoot('oversize')
    const w = W({ root, now: clock().now, limits: { rowMax: 8192 } })
    const add = Array.from({ length: 300 }, (_, i) => [i, 'msg-' + i, 'user', 'user', null, 'd'.repeat(32), 10])
    const m = w.append('request-manifest', { ref: { layer: 'bridge', rid: 'fq-a-b-1' }, data: { n: 300, add, truncated: false } })
    assert.ok(m)
    const big = w.append('op', { data: { pad: 'x'.repeat(10_000) } })
    assert.equal(big, null)
    assert.equal(w.state().droppedByKind.oversize, 1)
    assert.equal(w.state().errors.EOVERSIZE, 1)
    const next = w.append('op', {})
    assert.equal(next.lseq, m.lseq + 1, 'oversize 的不占 lseq')
    w.close('x')
    const { rows } = readAll(root)
    const row = rows.find((x) => x.id === m.id)
    assert.equal(row.data.truncated, true)
    assert.ok(row.data.add.length < 300 && row.data.add.length > 0)
    assert.deepEqual(row.data.add.at(-1), add.at(-1), '留下的是后面那些')
    assert.equal(row.data.add[0][0], 300 - row.data.add.length)
    assert.ok(Buffer.byteLength(JSON.stringify(row)) + 1 <= 8192)
    assertContinuous(rows)
  })
  test('ref / data 序列化不了 → null、EBADROW', () => {
    const root = mkRoot('badrow')
    const w = W({ root, now: clock().now })
    const cyc = {}
    cyc.self = cyc
    assert.equal(w.append('op', { data: cyc }), null)
    assert.equal(w.append('op', { ref: { n: 10n } }), null)
    assert.equal(w.state().errors.EBADROW, 2)
    const ok = w.append('op', {})
    assert.equal(ok.lseq, 2)
  })
})

// ================================================================ HMAC、假名

describe('HMAC、假名（写死的期望值）', () => {
  const E = {
    hmac_abc: 'f0133729c4163dede81e21cd47839256da58171238c8a0d874397c73b14e1e47',
    say: 'hmac:b612f53d46704f4f14ee8bce267f473b886f22efddb8316608d554be05fcdc6e',
    pseudo_group: 'h1c0b8d011059f03a',
    pseudo_private: 'he4838bf29806a6e1',
    pseudo_other: 'hc7ab67287e39516b',
    pseudo_onebot_x: 'h0638c337fb91c2eb',
    msg: '41aa81d8a845d39c21c9cbf57a0d4c8b',
    utt: 'hmac:fb53b3187af88301e457882cabfccc2e4713ee1a54ee2328cab69a72c2b10b23',
    blocks: 'hmac:7d989003b8e4548029e6ae1d246331af6aa033cd62d5210bc15c8abee025fe73',
    args: 'hmac:ec8e1dc7bae8469adadb19a28bee20a1b46cf5ea4a36dcc5412967f2398fb347',
    egress: 'hmac:965310886be11ca2e77f7a99beda0ea2ee7855f6e4604bf1ea6c60105071e855',
    tools: '6f53cba564986a577bb75e3b60936fe7',
    req: 'hmac:bc2eabac6fda815c956caa0be9f5359157869fe086bf1c94eaee30e0b9c383ba',
  }
  const all = (k) => [
    C.hmacHex(k, 'abc'),
    C.sayHash(k, '晚安'),
    C.pseudoId(k, 'qq:group', GROUP_QQ),
    C.pseudoId(k, 'qq:private', OWNER_QQ),
    C.messageDigest(k, { role: 'user', content: [{ type: 'text', text: 'hi' }] }),
    C.utteranceHash(k, [{ type: 'text', text: 'a' }, { type: 'image' }]),
    C.contentHash(k, [{ type: 'text', text: 'a' }]),
    C.argsHash(k, { b: [true, null], a: 1 }),
    C.egressHash(k, Buffer.from('{"x":1}')),
    C.toolsDigest(k, [{ name: 't' }]),
    C.manifestHash(k, { meta: { provider: 'p1', model: 'm1', other: 'ignored' }, digests: ['d1', 'd2'], tools: 'T', toolHistory: null }),
  ]
  test('同一输入同一键结果固定', () => {
    assert.deepEqual(all(KEY), [E.hmac_abc, E.say, E.pseudo_group, E.pseudo_private, E.msg, E.utt, E.blocks, E.args, E.egress, E.tools, E.req])
    assert.equal(C.pseudoChat(KEY, 'qq', 'temp:' + OWNER_QQ), 'x:' + E.pseudo_other)
    assert.equal(C.sessionRef(KEY, 'onebot-weird-1'), 'onebot-x-' + E.pseudo_onebot_x)
    assert.equal(C.hashOf(KEY, 'say', '晚安'), E.say)
    assert.equal(C.egressHash(KEY, new Uint8Array(Buffer.from('{"x":1}'))), E.egress)
  })
  test('换键全变', () => {
    const a = all(KEY)
    const b = all(KEY2)
    for (let i = 0; i < a.length; i++) assert.notEqual(a[i], b[i], String(i))
  })
  test('argsHash：字符串参数先 JSON.parse，和对象一样；解不开就按原字符串算', () => {
    assert.equal(C.argsHash(KEY, '{"a":1,"b":[true,null]}'), E.args)
    assert.equal(C.argsHash(KEY, '  {"b":[true,null],"a":1}  '), E.args)
    assert.equal(C.argsHash(KEY, 'not json'), C.hashOf(KEY, 'args', '"not json"'))
  })
  test('pseudoChat、pseudoAddress', () => {
    assert.equal(C.pseudoChat(KEY, 'qq', 'group:' + GROUP_QQ), 'group:' + E.pseudo_group)
    assert.equal(C.pseudoChat(KEY, 'qq', 'private:' + OWNER_QQ), 'private:' + E.pseudo_private)
    assert.equal(C.pseudoChat(KEY, 'claude', 'desk'), 'desk')
    assert.equal(C.pseudoChat(KEY, 'mc', 'chat'), 'chat')
    assert.equal(C.pseudoChat(KEY, 'vrc', 'chatbox'), 'chatbox')
    assert.match(C.pseudoChat(KEY, 'mc', 'Some Player 1'), /^h[0-9a-f]{16}$/)
    assert.equal(C.pseudoAddress(KEY, 'qq:group:' + GROUP_QQ), 'qq:group:' + E.pseudo_group)
    assert.equal(C.pseudoAddress(KEY, 'claude:desk'), 'claude:desk')
    assert.equal(C.pseudoAddress(KEY, 'sts:game'), 'sts:game')
    assert.equal(C.pseudoAddress(KEY, 'nocolon'), null)
    assert.equal(C.pseudoAddress(KEY, 'QQ:group:1'), null)
    assert.equal(C.pseudoAddress(KEY, null), null)
  })
  test('sessionRef：onebot 会话 id 里的号换成同一个假名，后缀原样；别的原样', () => {
    assert.equal(C.sessionRef(KEY, 'onebot-group-' + GROUP_QQ), 'onebot-group-' + E.pseudo_group)
    assert.equal(C.sessionRef(KEY, 'onebot-group-' + GROUP_QQ + '-xyz'), 'onebot-group-' + E.pseudo_group + '-xyz')
    assert.equal(C.sessionRef(KEY, 'onebot-group-' + GROUP_QQ + '_sub:abc'), 'onebot-group-' + E.pseudo_group + '_sub:abc')
    assert.equal(C.sessionRef(KEY, 'onebot-private-' + OWNER_QQ), 'onebot-private-' + E.pseudo_private)
    assert.equal(C.sessionRef(KEY, 'session-abc'), 'session-abc')
    assert.equal(C.sessionRef(KEY, 42), null)
    // 同一个群：会话假名和聊天假名相同
    assert.equal(C.sessionRef(KEY, 'onebot-group-' + GROUP_QQ).slice('onebot-group-'.length), C.pseudoChat(KEY, 'qq', 'group:' + GROUP_QQ).slice('group:'.length))
  })
  test('baseSid', () => {
    assert.equal(C.baseSid('session-1_sub:abc'), 'session-1')
    assert.equal(C.baseSid('session-1'), 'session-1')
    assert.equal(C.baseSid(null), null)
  })
  test('没有键 / 键不是 32 字节 → null', () => {
    assert.equal(C.hmacHex(null, 'a'), null)
    assert.equal(C.hmacHex(Buffer.alloc(31), 'a'), null)
    assert.equal(C.hmacHex(KEY, 5), null)
    assert.equal(C.pseudoId(null, 'qq:group', GROUP_QQ), null)
    assert.equal(C.pseudoChat(null, 'qq', 'group:' + GROUP_QQ), null)
    assert.equal(C.sessionRef(null, 'onebot-group-' + GROUP_QQ), null)
    assert.equal(C.sayHash(null, 'x'), null)
    assert.equal(C.toolsDigest(KEY, undefined), null)
  })
  test('canonicalJson 的规矩', () => {
    assert.equal(C.canonicalJson({ b: 1, a: [1, undefined, () => 1, Symbol('s')], c: undefined, d: NaN, e: Infinity, f: 10n, g: -0 }), '{"a":[1,null,null,null],"b":1,"d":null,"e":null,"f":"10","g":0}')
    assert.equal(C.canonicalJson(Buffer.from([1, 2])), '{"data":[1,2],"type":"Buffer"}')
    assert.equal(C.canonicalJson(new Uint8Array([3, 4])), '[3,4]')
    assert.equal(C.canonicalJson({ t: new Date(Date.parse(T0)) }), `{"t":"${T0}"}`)
    assert.equal(C.canonicalJson({ x: { toJSON: () => ({ z: 1, y: 2 }) } }), '{"x":{"y":2,"z":1}}')
    assert.equal(C.canonicalJson({ '中': 1, 'é': 2, 'B': 3, 'a': 4, 'b': 5 }), '{"B":3,"a":4,"b":5,"é":2,"中":1}')
    const s = 'q"\\\n\t' + String.fromCharCode(0x2028) + String.fromCharCode(0xd800) + '汉'
    assert.equal(C.canonicalJson(s), JSON.stringify(s))
    assert.equal(C.canonicalJson([new Number(1), new String('s'), new Boolean(false)]), '[1,"s",false]')
    const cyc = { a: 1 }
    cyc.me = cyc
    assert.equal(C.canonicalJson(cyc), null)
    assert.equal(C.canonicalJson(undefined), null)
    const shared = { k: 1 }
    assert.equal(C.canonicalJson([shared, shared]), '[{"k":1},{"k":1}]', '同一个对象出现两次不算循环')
    assert.equal(C.contentHash(KEY, cyc), null)
  })
  test('utteranceHash：字符串当一个文字块；桥 route 那行和插件 user/message 那行相等', () => {
    const text = '（主人 · qq:private:' + OWNER_QQ + '）\n' + SENTINELS[0]
    assert.equal(C.utteranceHash(KEY, text), C.utteranceHash(KEY, [{ type: 'text', text }]))
    assert.notEqual(C.utteranceHash(KEY, text), C.utteranceHash(KEY, [{ type: 'text', text }, { type: 'image' }]))
    assert.equal(C.utteranceHash(KEY, 5), null)
  })
})

// ================================================================ 信封和读者

describe('信封、门、读者', () => {
  const CLAUDE_LABEL = 'Claude（替主人搭路由的那个 AI，不是主人）'
  test('envelopeOf', () => {
    assert.deepEqual(C.envelopeOf('（主人 · qq:private:' + OWNER_QQ + '）'), { channel: 'qq', chat: 'private:' + OWNER_QQ })
    assert.deepEqual(C.envelopeOf('（某群（一号） · qq:group:' + GROUP_QQ + '）'), { channel: 'qq', chat: 'group:' + GROUP_QQ })
    assert.deepEqual(C.envelopeOf('（' + CLAUDE_LABEL + ' · claude:desk）'), { channel: 'claude', chat: 'desk' })
    assert.deepEqual(C.envelopeOf('（a · b · mc:chat）'), { channel: 'mc', chat: 'chat' })
    assert.deepEqual(C.envelopeOf('（尖塔 · sts:game）\n第二行'), { channel: 'sts', chat: 'game' })
    assert.deepEqual(C.envelopeOf('（ · vrc:chatbox）'), { channel: 'vrc', chat: 'chatbox' })
    assert.equal(C.envelopeOf('正文\n（x · qq:group:1）'), null, '第一行之后才有的不算')
    for (const bad of ['（x · qq:group:1', '（x · QQ:group:1）', '（x · qq:group 1）', 'x · qq:group:1）', '（qq:group:1）', '（x ·qq:group:1）', '（x · qq:）', 5, null]) assert.equal(C.envelopeOf(bad), null, String(bad))
  })
  test('envelopeOf 在超长行上不回溯成平方', () => {
    const long = '（' + ' · a:'.repeat(60_000) + 'x'
    const t = Date.now()
    assert.equal(C.envelopeOf(long), null)
    assert.ok(Date.now() - t < 500)
  })
  test('gateOf', () => {
    assert.equal(C.gateOf('sys-im-qq-1794000000000-57-x'), 'x')
    assert.equal(C.gateOf('sys-im-qq-1794000000000-57-a'), 'a')
    assert.equal(C.gateOf('im-qq-1794000000000-3-m'), 'm')
    assert.equal(C.gateOf('im-qq-1794000000000-3'), null, '老 id 没有门字母')
    assert.equal(C.gateOf('im-mc-1794000000000'), null, '更早的没有序号')
    assert.equal(C.gateOf('sys-wake-1'), null)
    assert.equal(C.gateOf('sys-im-qq-1-2-z'), null)
    assert.equal(C.gateOf(undefined), null)
  })
  test('readersOfChat 的表', () => {
    const r = (channel, chat) => C.readersOfChat(KEY, { channel, chat, ownerPseudo: OWNER })
    const g = 'qq:group:' + C.pseudoId(KEY, 'qq:group', GROUP_QQ)
    const p = 'qq:private:' + C.pseudoId(KEY, 'qq:private', GUEST_QQ)
    assert.deepEqual(r('qq', 'private:' + OWNER_QQ), { principal: 'owner', readers: ['fish', 'owner'] })
    assert.equal(C.normReaderRole('cat'), 'owner')
    assert.equal(C.normReaderRole('owner'), 'owner')
    assert.deepEqual(r('qq', 'private:' + GUEST_QQ), { principal: p, readers: ['fish', p] })
    assert.deepEqual(r('qq', 'group:' + GROUP_QQ), { principal: g, readers: ['fish', g] })
    assert.deepEqual(r('claude', 'desk'), { principal: 'claude', readers: ['claude', 'fish'] })
    assert.deepEqual(r('mc', 'chat'), { principal: 'mc:chat', readers: ['fish', 'mc:chat'] })
    assert.deepEqual(r('sts', 'game'), { principal: 'sts:game', readers: ['fish', 'sts:game'] })
    assert.deepEqual(r('telegram', 'owner'), { principal: 'owner', readers: ['fish', 'owner'] })
    const room = 'telegram:group:' + C.pseudoId(KEY, 'telegram', '-10003:4')
    assert.deepEqual(r('telegram', '-10003:4'), { principal: room, readers: ['fish', room] })
    const peer = 'telegram:private:' + C.pseudoId(KEY, 'telegram', 'private:10004')
    assert.deepEqual(r('telegram', 'private:10004'), { principal: peer, readers: ['fish', peer] })
    assert.deepEqual(r('telegram', '10001'), { principal: null, readers: ['fish'] })
    assert.deepEqual(r('vrc', 'chatbox'), { principal: null, readers: ['fish'] })
    assert.deepEqual(r('qq', 'temp:1'), { principal: null, readers: ['fish'] })
  })
  test('Telegram 私聊的本人标记和混合来源分开', () => {
    const route = gate => C.classifyRoute(KEY, { channel: 'telegram', chat: 'owner', requestId: 'sys-im-telegram-1-2-' + gate })
    assert.deepEqual(route('a').readers, ['fish', 'owner'])
    assert.equal(route('x').author, 'mixed')
    assert.deepEqual(route('x').readers, ['fish'])
    assert.deepEqual(route('m').readers, ['fish'])
  })
  test('classifyRoute：作者看门、读者看聊天；教学便条整条只给她', () => {
    const g = 'qq:group:' + C.pseudoId(KEY, 'qq:group', GROUP_QQ)
    const base = { channel: 'qq', chat: 'group:' + GROUP_QQ, ownerPseudo: OWNER }
    const m = C.classifyRoute(KEY, { ...base, requestId: 'sys-im-qq-1-2-m', teachLines: 0 })
    assert.deepEqual(m, { author: g, relayer: 'onebot+bridge', readers: ['fish', g], readersBy: 'envelope', gate: 'm', chat: 'group:' + C.pseudoId(KEY, 'qq:group', GROUP_QQ), envelopeReaders: null })
    assert.equal(C.classifyRoute(KEY, { ...base, requestId: 'sys-im-qq-1-2-x' }).author, 'mixed')
    assert.equal(C.classifyRoute(KEY, { ...base, requestId: 'sys-im-qq-1-2-a' }).author, 'owner')
    assert.equal(C.classifyRoute(KEY, { ...base, requestId: 'im-qq-1-2' }).author, g, '老 id 在群里按这个群')
    assert.equal(C.classifyRoute(KEY, { channel: 'qq', chat: 'private:' + OWNER_QQ, ownerPseudo: OWNER, requestId: 'im-qq-1-2' }).author, 'owner', '老 id 在主人的私聊按 owner')
    const t = C.classifyRoute(KEY, { ...base, requestId: 'sys-im-qq-1-2-a', teachLines: 2 })
    assert.deepEqual([t.readers, t.readersBy, t.envelopeReaders], [['fish'], 'rule', ['fish', g]])
    const v = C.classifyRoute(KEY, { channel: 'vrc', chat: 'chatbox', requestId: 'sys-im-vrc-1-2-m' })
    assert.deepEqual([v.author, v.relayer, v.readers], ['unknown', 'bridge', ['fish']])
  })
  test('classifyUserMessage：表里每一行（含 2′）', () => {
    const cls = (o) => C.classifyUserMessage(KEY, { ownerPseudo: OWNER, ...o })
    const pick = (r) => [r.origin, r.author, r.relayer, r.readers, r.readersBy]
    const g = 'qq:group:' + C.pseudoId(KEY, 'qq:group', GROUP_QQ)
    // 1 便条
    const n = cls({ msgId: 'fish-note-1', blocks: [{ type: 'text', text: SENTINELS[1] }] })
    assert.deepEqual([...pick(n), n.foreign], ['note', 'others', 'dsh-fish', ['fish'], 'rule', true])
    assert.notEqual(cls({ msgId: 'fish-note-1', rpcId: 'sys-wake-1' }).origin, 'note', '带 rpcId 的不是便条')
    // 2 路由来的
    const a = cls({ rpcId: 'sys-im-qq-1794000000000-1-a', blocks: [{ type: 'text', text: '（主人 · qq:private:' + OWNER_QQ + '）\n' + SENTINELS[0] }] })
    assert.deepEqual(pick(a), ['route', 'owner', 'onebot+bridge', ['fish', 'owner'], 'envelope'])
    assert.deepEqual([a.gate, a.channel, a.chat, a.teachLines, a.envelopeReaders, a.foreign], ['a', 'qq', 'private:' + OWNER, 0, null, false])
    const gm = cls({ rpcId: 'sys-im-qq-1794000000000-2-m', blocks: '（群名 · qq:group:' + GROUP_QQ + '）\n' + SENTINELS[1] })
    assert.deepEqual(pick(gm), ['route', g, 'onebot+bridge', ['fish', g], 'envelope'])
    assert.equal(cls({ rpcId: 'sys-im-qq-1794000000000-3-x', blocks: '（群名 · qq:group:' + GROUP_QQ + '）\n…' }).author, 'mixed')
    assert.equal(cls({ rpcId: 'im-qq-1794000000000-3', blocks: '（主人 · qq:private:' + OWNER_QQ + '）\n…' }).author, 'owner')
    const cd = cls({ rpcId: 'sys-im-claude-1794000000000-5-m', blocks: [{ type: 'text', text: '（Claude（替主人搭路由的那个 AI，不是主人） · claude:desk）\n…' }] })
    assert.deepEqual(pick(cd), ['route', 'claude', 'bridge', ['claude', 'fish'], 'envelope'])
    // 教学便条
    const tl = cls({ rpcId: 'sys-im-qq-1794000000000-6-a', blocks: '（群名 · qq:group:' + GROUP_QQ + '）\n正文\n\n（教学模式：你 11-20 12:00 交给主人看的「…」（t-1120-1200），主人放行了。）\n（教学模式：另一条，主人没让发，没发出去。）\n（不是教学模式的括号）' })
    assert.deepEqual([tl.origin, tl.readers, tl.readersBy, tl.teachLines, tl.envelopeReaders], ['route', ['fish'], 'rule', 2, ['fish', g]])
    // 2′
    const u1 = cls({ rpcId: 'sys-im-qq-1794000000000-7-a', blocks: '没有信封' })
    assert.deepEqual(pick(u1), ['unknown', 'unknown', null, ['fish'], 'strictest'])
    const u2 = cls({ rpcId: 'sys-im-mc-1794000000000-8-a', blocks: '（主人 · qq:private:' + OWNER_QQ + '）\n渠道对不上' })
    assert.deepEqual(pick(u2), ['unknown', 'unknown', null, ['fish'], 'strictest'])
    // 3 桌面打字；路由来的优先
    assert.deepEqual(pick(cls({ sourceKind: 'user', clientTimeZone: 'Asia/Tokyo', blocks: SENTINELS[0] })), ['desk', 'owner', 'host', ['fish', 'owner'], 'rule'])
    assert.equal(cls({ sourceKind: 'user', clientTimeZone: 'Asia/Tokyo', rpcId: 'sys-im-qq-1794000000000-9-a', blocks: '（主人 · qq:private:' + OWNER_QQ + '）\nx' }).origin, 'route')
    assert.notEqual(cls({ sourceKind: 'user', blocks: 'x' }).origin, 'desk', '没有 clientTimeZone 不算桌面打字')
    // 4、5
    for (const id of ['sys-wake-123', 'wake-fresh-1', 'sys-proactive-9']) assert.deepEqual(pick(cls({ rpcId: id })), ['self', 'dsh-fish', 'dsh-fish', ['fish'], 'rule'], id)
    for (const id of ['sys-after-1', 'reach-2', 'sys-night-3']) assert.deepEqual(pick(cls({ rpcId: id })), ['self', 'bridge', 'bridge', ['fish'], 'rule'], id)
    // 6、7、8
    assert.deepEqual(pick(cls({ sourceKind: 'fish-wake' })), ['self', 'dsh-fish', 'dsh-fish', ['fish'], 'rule'])
    assert.deepEqual(pick(cls({ sourceKind: 'schedule' })), ['self', 'fish', 'host', ['fish'], 'rule'])
    for (const k of ['time-context', 'model-selection', 'runtime-context', 'tool-jobs', 'repeat-tool-reminder', 'skill-catalog', 'retry',
      'plan-mode', 'ptc-mode', 'compact-checkpoint', 'user-approval', 'skill-invocation', 'cordis-host-runner']) {
      const h = cls({ sourceKind: k })
      assert.deepEqual([...pick(h), h.derived, h.foreign], ['host', 'host', 'host', ['fish'], 'rule', null, false], k)
    }
    // 7a Mem 的开场包、回忆（v1.3）：派生物，不和时间提示同一档；带 rpcId 也一样（rpcId 不是 im 形状时）
    for (const k of ['plugin:nowledge-mem', 'plugin:nowledge', 'nowledge-recall', 'nowledge']) {
      const d = cls({ sourceKind: k, blocks: [{ type: 'text', text: SENTINELS[2] }] })
      assert.deepEqual([...pick(d), d.derived, d.foreign, d.gate, d.channel, d.chat, d.teachLines, d.envelopeReaders], ['derived', 'derived:mem', 'host', ['fish'], 'strictest', 'mem', false, null, null, null, 0, null], k)
    }
    assert.equal(cls({ sourceKind: 'plugin:nowledge-mem', rpcId: 'sys-wake-9' }).origin, 'self', '叫醒的 rpcId 先认（第 4 行在前）')
    assert.equal(cls({ sourceKind: 'plugin:nowledge-mem', rpcId: 'sys-im-qq-1794000000000-10-a', blocks: '（主人 · qq:private:' + OWNER_QQ + '）\nx' }).origin, 'route', '路由来的先认')
    assert.equal(cls({ sourceKind: 'user', clientTimeZone: 'Asia/Tokyo' }).derived, null)
    // 第 8 行只认列出的名字：别的 plugin: 来源（含 onebot 直接送进旧群会话的）落到 10，按最严；名字里只是带 nowledge 的不算
    for (const k of ['plugin:foo', 'plugin:dsh-onebot', 'plugin:', 'plugin', 'time-context-x', 'x-nowledge', 'Plugin:nowledge-mem',
      'agent-message', 'subagent-settled', 'session-auto-resume', 'user-question-reply']) {
      const u = cls({ sourceKind: k })
      assert.deepEqual([...pick(u), u.derived], ['unknown', 'unknown', null, ['fish'], 'strictest', null], k)
    }
    // 9、10
    assert.deepEqual(pick(cls({ rpcId: 'sys-helper-reply-1' })), ['unknown', 'unknown', 'bridge', ['fish'], 'strictest'])
    assert.deepEqual(pick(cls({ sourceKind: 'mystery' })), ['unknown', 'unknown', null, ['fish'], 'strictest'])
    assert.deepEqual(pick(cls({})), ['unknown', 'unknown', null, ['fish'], 'strictest'])
    // derived 只在 7a 不是 null
    for (const o of [{ msgId: 'fish-note-1' }, { rpcId: 'sys-helper-reply-1' }, { sourceKind: 'fish-wake' }, { sourceKind: 'schedule' }, { rpcId: 'sys-im-qq-1794000000000-7-a', blocks: '没有信封' }, {}]) assert.equal(cls(o).derived, null, JSON.stringify(o))
  })
  test('derivedOfTool：Mem 工具的结果是派生物（v1.3）', () => {
    assert.equal(C.MEM_TOOL_PREFIX, 'mcp__nowledge_mem__')
    for (const n of ['find_skills', 'get_memory_by_id', 'library_add', 'mem_fs', 'memory_add', 'memory_search', 'memory_update', 'read_source_content', 'report_skill_outcome', 'thread_fetch_messages', 'thread_search', 'sync_thread', 'check_claims']) assert.equal(C.derivedOfTool('mcp__nowledge_mem__' + n), 'mem', n)
    for (const n of ['mcp__nowledge_mem__', 'her_recall', 'qq_history', 'search_context', 'decompress', 'mcp__wincu__snapshot', 'mcp__nowledge_memx__a', 'MCP__NOWLEDGE_MEM__memory_search', 'x_mcp__nowledge_mem__memory_search', '?', '', null, undefined, 5, {}]) assert.equal(C.derivedOfTool(n), null, String(n))
  })
  test('读者代数', () => {
    assert.deepEqual(C.unionReaders([['fish', 'owner'], ['fish', 'qq:group:h1'], null]), ['fish', 'owner', 'qq:group:h1'])
    assert.deepEqual(C.unionReaders([]), [])
    assert.deepEqual(C.intersectReaders([['fish', 'owner'], ['fish', 'qq:group:h1']]), ['fish'])
    assert.deepEqual(C.intersectReaders([['fish', 'owner'], ['fish', 'owner']]), ['fish', 'owner'])
    assert.deepEqual(C.intersectReaders([['owner']]), ['fish', 'owner'], 'fish 一定在')
    assert.equal(C.intersectReaders([]), null)
    assert.equal(C.intersectReaders([null]), null)
    assert.deepEqual(C.unionReaders([['b', 'a'], ['c']]), C.unionReaders([['c'], ['a', 'b']]), '排序稳定')
  })
})

// ================================================================ 摘要和清单

describe('摘要和清单', () => {
  test('messageDigest：不受键顺序影响、受 content 影响、不看 id / source', () => {
    const a = C.messageDigest(KEY, { role: 'user', content: [{ type: 'text', text: SENTINELS[0] }], id: 'm1', source: { kind: 'user', rpcId: 'x' } })
    const b = C.messageDigest(KEY, { source: { kind: 'other' }, id: 'm2', content: [{ text: SENTINELS[0], type: 'text' }], role: 'user' })
    assert.equal(a, b)
    assert.match(a, /^[0-9a-f]{32}$/)
    assert.notEqual(a, C.messageDigest(KEY, { role: 'user', content: [{ type: 'text', text: SENTINELS[1] }] }))
    assert.notEqual(a, C.messageDigest(KEY, { role: 'assistant', content: [{ type: 'text', text: SENTINELS[0] }] }))
    assert.notEqual(C.messageDigest(KEY, { role: 'tool', content: [], toolCallId: 'c1' }), C.messageDigest(KEY, { role: 'tool', content: [], toolCallId: 'c1', isError: true }))
    assert.equal(C.messageDigest(KEY, null), null)
  })
  test('manifestDelta：第一份、纯追加、中间改一条、删尾、全换、一样', () => {
    assert.deepEqual(C.manifestDelta(null, ['a']), { lcp: 0, removed: 0, divergeAt: null, first: true })
    assert.deepEqual(C.manifestDelta(['a', 'b'], ['a', 'b', 'c']), { lcp: 2, removed: 0, divergeAt: null, first: false })
    assert.deepEqual(C.manifestDelta(['a', 'b', 'c'], ['a', 'X', 'c']), { lcp: 1, removed: 2, divergeAt: 1, first: false })
    assert.deepEqual(C.manifestDelta(['a', 'b', 'c'], ['a', 'b']), { lcp: 2, removed: 1, divergeAt: 2, first: false })
    assert.deepEqual(C.manifestDelta(['a', 'b', 'c'], ['x', 'y']), { lcp: 0, removed: 3, divergeAt: 0, first: false })
    assert.deepEqual(C.manifestDelta(['a', 'b'], ['a', 'b']), { lcp: 2, removed: 0, divergeAt: null, first: false })
    assert.equal(C.manifestDelta(['a'], 'x'), null)
  })
  test('chainOf', () => {
    assert.equal(C.chainOf({}), 'loop')
    assert.equal(C.chainOf({ purpose: undefined }), 'loop')
    assert.equal(C.chainOf({ purpose: 'compact' }), 'side:compact')
    assert.equal(C.chainOf({ purpose: 'session.title_v2' }), 'side:session.title_v2')
    assert.equal(C.chainOf({ purpose: '有空格 的' }), 'side:?')
    assert.equal(C.chainOf({ purpose: null }), 'side:?')
    assert.equal(C.chainOf({ purpose: 'x'.repeat(41) }), 'side:?')
    assert.equal(C.chainOf(null), null)
  })
})

// ================================================================ 时间、用量

describe('时间、用量汇总', () => {
  test('isoOf / localDay / localMonth / providerOf / maskPath', () => {
    assert.equal(C.isoOf(Date.parse(T0)), T0)
    assert.equal(C.isoOf(NaN), null)
    assert.equal(C.isoOf(1e20), null)
    assert.equal(C.localDay(Date.parse('2026-11-19T14:59:59.999Z'), 540), '2026-11-19')
    assert.equal(C.localDay(Date.parse('2026-11-19T15:00:00.000Z'), 540), '2026-11-20')
    assert.equal(C.localMonth(Date.parse('2026-11-30T15:00:00.000Z'), 540), '2026-12')
    assert.equal(C.localDay(0, 'x'), null)
    assert.equal(C.providerOf({ upstreamHost: 'api.anthropic.com' }), 'anthropic')
    assert.equal(C.providerOf({ upstreamHost: 'API.DeepSeek.com:443' }), 'deepseek')
    assert.equal(C.providerOf({ upstreamHost: 'example.test' }), 'example.test')
    assert.equal(C.providerOf({ protocol: 'anthropic' }), 'anthropic')
    assert.equal(C.providerOf({}), null)
    const home = path.join(TMP, 'home-mask')
    assert.equal(C.maskPath(path.join(home, '.dsh-fish-ledger'), home), '~/.dsh-fish-ledger')
    assert.equal(C.maskPath(path.join(home, 'a', 'b'), home), '~/a/b')
    assert.equal(C.maskPath(home, home), '~')
    assert.equal(C.maskPath(path.join(TMP, 'elsewhere'), home), '<FISH_LEDGER_DIR>')
    assert.equal(C.maskPath(home + '-sibling', home), '<FISH_LEDGER_DIR>')
    assert.equal(C.maskPath(null, home), null)
  })
  test('rollupUsage：东京 0 点前后分天、cached 为 null 不算进命中、按模型分开、side 另计、bySession 只留 20 个、只留最近 N 天', () => {
    const prov = (at, d, ref = {}) => ({ kind: 'usage', learnedAt: at, ref: { layer: 'provider', sid: 'session-main_sub:abc', ...ref }, data: { provider: 'anthropic', model: 'claude-opus-5-5', lane: 'main', ...d } })
    const dsh = (at, d, ref = {}) => ({ kind: 'usage', learnedAt: at, ref: { layer: 'dsh', sessionId: 'session-main', ...ref }, data: { provider: 'anthropic', model: 'claude-opus-5-5', main: true, ...d } })
    const rows = [
      prov('2026-11-19T14:59:59.000Z', { total: 100, cached: 60, creation: 10, uncached: 30, output: 5 }),
      prov('2026-11-19T15:00:00.000Z', { total: 200, cached: null, creation: 0, uncached: 200, output: 7, lane: 'side' }),
      prov('2026-11-19T15:00:01.000Z', { total: 50, cached: 50, creation: 0, uncached: 0, output: 1, provider: 'deepseek', model: 'deepseek-flash' }),
      dsh('2026-11-19T15:30:00.000Z', { input: 40, output: 3, cacheRead: 30, cacheWrite: 5, reasoning: null, total: 43 }),
      { kind: 'op', learnedAt: '2026-11-19T15:30:00.000Z', ref: { layer: 'dsh' }, data: { total: 999 } },
    ]
    for (let i = 0; i < 25; i++) for (let k = 0; k <= i; k++) rows.push(dsh('2026-11-20T01:00:00.000Z', { input: 1, total: 1, main: false }, { sessionId: `onebot-group-h${String(i).padStart(16, '0')}` }))
    const d = C.rollupUsage(rows, { tzOffsetMin: 540 })
    assert.deepEqual(Object.keys(d).sort(), ['2026-11-19', '2026-11-20'])
    assert.deepEqual(d['2026-11-19'].provider['anthropic/claude-opus-5-5'], { requests: 1, total: 100, cached: 60, creation: 10, uncached: 30, output: 5, side: 0 })
    assert.deepEqual(d['2026-11-20'].provider['anthropic/claude-opus-5-5'], { requests: 1, total: 200, cached: 0, creation: 0, uncached: 200, output: 7, side: 1 })
    assert.equal(d['2026-11-20'].provider['deepseek/deepseek-flash'].cached, 50)
    assert.deepEqual(d['2026-11-20'].dsh['anthropic/claude-opus-5-5'], { messages: 1 + 325, input: 40 + 325, output: 3, cacheRead: 30, cacheWrite: 5, reasoning: 0 })
    assert.deepEqual(d['2026-11-19'].bySession, { 'session-main': { main: false, requests: 1, total: 100 } }, '代理行的 sid 先 baseSid')
    const bs = d['2026-11-20'].bySession
    assert.equal(Object.keys(bs).length, 20)
    assert.ok(!('onebot-group-h' + '0'.repeat(16) in bs), '请求最少的被挤掉')
    assert.equal(bs['session-main'], undefined, 'session-main 只有 3 个请求，排不进前 20')
    assert.equal(d['2026-11-20'].cost, null)
    const many = []
    for (let i = 0; i < 40; i++) many.push(prov(new Date(Date.parse('2026-10-01T03:00:00.000Z') + i * 86_400_000).toISOString(), { total: 1 }))
    const d2 = C.rollupUsage(many, { tzOffsetMin: 540, days: 35 })
    assert.equal(Object.keys(d2).length, 35)
    assert.equal(Object.keys(d2).sort()[0], '2026-10-06')
    assert.equal(C.rollupUsage('x', { tzOffsetMin: 540 }), null)
  })
})

// ================================================================ 对账

describe('对账（每一类）', () => {
  const t0 = Date.parse(T0)
  const at = (ms) => new Date(t0 + ms).toISOString()
  const T1 = 3_600_000
  const b = (lseq, kind, f = {}) => ({ schema: 1, writer: 'bridge', epoch: 1, lseq, id: `b1-${lseq}`, kind, ref: {}, data: null, readers: null, learnedAt: at(lseq * 1000), status: null, hash: null, ...f })
  const p = (lseq, kind, f = {}) => ({ ...b(lseq, kind, f), writer: 'plugin', id: `p1-${lseq}`, ...f })
  const g = (lseq, kind, f = {}) => ({ ...b(lseq, kind, f), writer: 'proxy', id: `g1-${lseq}`, ...f })
  const U = (n, gate) => `sys-im-qq-1794000000000-${n}-${gate}`
  const R = (n) => `fq-a-b-${n}`
  const bridgeRows = [
    b(1, 'op', { ref: { layer: 'writer', action: 'writer-start' }, data: { resume: false }, learnedAt: at(0) }),
    b(2, 'request-manifest', { ref: { layer: 'bridge', rid: R(1), sessionId: 'session-s1' }, data: { model: 'm1' } }),
    b(3, 'request-manifest', { ref: { layer: 'bridge', rid: R(2), sessionId: 'session-s1' }, data: { model: 'm1' } }),
    b(4, 'request-manifest', { ref: { layer: 'bridge', rid: R(3), sessionId: 'session-s2' }, data: { model: 'm1' } }),
    b(5, 'request-manifest', { ref: { layer: 'bridge', rid: R(4), sessionId: 'session-s2' }, data: { model: 'm1' } }),
    b(6, 'utterance', { ref: { layer: 'route', rpcId: U(1, 'a') }, hash: 'hmac:H1' }),
    b(7, 'op', { ref: { layer: 'route', action: 'route', rpcId: U(1, 'a') }, status: 'routed' }),
    b(8, 'utterance', { ref: { layer: 'route', rpcId: U(2, 'm') }, hash: 'hmac:H2' }),
    b(9, 'op', { ref: { layer: 'route', action: 'route', rpcId: U(2, 'm') }, status: 'routed' }),
    b(10, 'utterance', { ref: { layer: 'route', rpcId: U(3, 'x') }, hash: 'hmac:H3' }),
    b(11, 'op', { ref: { layer: 'route', action: 'route', rpcId: U(3, 'x') }, status: 'failed' }),
    b(12, 'utterance', { ref: { layer: 'route', rpcId: U(4, 'a') }, hash: 'hmac:H4', readers: ['fish'], data: { teachLines: 1 } }),
    b(13, 'op', { ref: { layer: 'route', action: 'route', rpcId: U(4, 'a') }, status: 'routed' }),
    b(14, 'delivery', { ref: { layer: 'out', callId: 'c1' } }),
    b(15, 'op', { ref: { layer: 'out', action: 'deliver', callId: 'c1' }, status: 'sent' }),
    b(16, 'delivery', { ref: { layer: 'out', callId: 'c2' } }),
    b(17, 'delivery', { ref: { layer: 'out', callId: null, teachId: 't-1120-1200' } }),
    b(18, 'delivery', { ref: { layer: 'out', callId: null, teachId: 't-1120-1200' } }),
    b(19, 'op', { ref: { layer: 'out', action: 'deliver', callId: null, teachId: 't-1120-1200' }, status: 'sent' }),
    b(22, 'op', { ref: { layer: 'out', action: 'deliver', callId: 'c3' }, status: 'rejected', data: { reason: 'args' } }),
    b(24, 'op', { ref: { layer: 'writer', action: 'dropped' }, data: { count: 1, byKind: { 'request-manifest': 1 }, firstLseq: 23, lastLseq: 23 } }),
    b(25, 'op', { ref: { layer: 'out', action: 'deliver', teachId: 't-1120-1201' }, status: 'queued', data: { reason: 'teach' } }),
    b(26, 'op', { ref: { layer: 'out', action: 'deliver', callId: 'c4' }, status: 'poke', data: { reason: null } }),
    b(27, 'op', { ref: { layer: 'writer', action: 'writer-start' }, data: { resume: false }, learnedAt: at(T1) }),
    b(28, 'utterance', { ref: { layer: 'route', rpcId: U(5, 'a') }, hash: 'hmac:H5', learnedAt: at(T1 + 1000) }),
    b(29, 'op', { ref: { layer: 'route', action: 'route', rpcId: U(5, 'a') }, status: 'routed', learnedAt: at(T1 + 2000) }),
    b(30, 'op', { ref: { layer: 'writer', action: 'writer-start' }, data: { resume: true }, learnedAt: at(T1 + 3000) }),
    b(31, 'op', { ref: { layer: 'route', action: 'route', rpcId: U(6, 'a') }, status: 'routed', learnedAt: at(T1 + 4000) }),
    b(31, 'op', { ref: { layer: 'writer', action: 'test' }, learnedAt: at(T1 + 4000) }),
  ]
  const pluginRows = [
    p(1, 'utterance', { ref: { layer: 'dsh', rpcId: U(1, 'a') }, hash: 'hmac:H1', data: { origin: 'route' }, learnedAt: at(5500) }),
    p(2, 'utterance', { ref: { layer: 'dsh', rpcId: U(3, 'x') }, hash: 'hmac:H3x', data: { origin: 'route' }, learnedAt: at(10_500) }),
    p(3, 'utterance', { ref: { layer: 'dsh', rpcId: U(4, 'a') }, hash: 'hmac:H4', readers: ['fish'], data: { origin: 'route', teachLines: 1 }, learnedAt: at(12_500) }),
    p(4, 'tool-result', { ref: { layer: 'dsh', tool: 'im_send', callId: 'c1' } }),
    p(5, 'tool-result', { ref: { layer: 'dsh', tool: 'im_send', callId: 'c9' } }),
    p(6, 'tool-result', { ref: { layer: 'dsh', tool: 'read', callId: 'c10' } }),
    p(7, 'utterance', { ref: { layer: 'dsh', rpcId: U(5, 'a') }, hash: 'hmac:H5', data: { origin: 'route' }, learnedAt: at(T1 + 1500) }),
    p(8, 'utterance', { ref: { layer: 'dsh', rpcId: 'sys-wake-1' }, data: { origin: 'self' }, learnedAt: at(T1 + 9000) }),
  ]
  const proxyRows = [
    g(1, 'request-manifest', { ref: { layer: 'egress', fishReq: R(1), captureId: 'K1' }, data: { lane: 'main', model: 'm1' }, learnedAt: at(2500) }),
    g(2, 'usage', { ref: { layer: 'provider', captureId: 'K1' }, data: { lane: 'main' } }),
    g(3, 'request-manifest', { ref: { layer: 'egress', fishReq: R(3), captureId: 'K3' }, data: { lane: 'main', model: 'm2' }, learnedAt: at(4500) }),
    g(4, 'request-manifest', { ref: { layer: 'egress', fishReq: R(4), captureId: 'K4' }, data: { lane: 'main', model: 'm1' }, learnedAt: at(20 * 60_000 + 5000) }),
    g(5, 'request-manifest', { ref: { layer: 'egress', fishReq: 'fq-zz-zz-9', captureId: 'K5' }, data: { lane: 'main' } }),
    g(6, 'request-manifest', { ref: { layer: 'egress', fishReq: null, captureId: 'K6' }, data: { lane: 'main' } }),
    g(7, 'request-manifest', { ref: { layer: 'egress', fishReq: null }, data: { lane: 'side', reason: 'nudge-decide' } }),
    g(8, 'request-manifest', { ref: { layer: 'egress', fishReq: R(1), captureId: 'K1' }, data: { lane: 'resend', reason: 'refold', model: 'm1' }, learnedAt: at(2600) }),
    g(9, 'usage', { ref: { layer: 'provider', captureId: null }, data: { lane: 'side' } }),
  ]
  const statusSnapshots = [{ at: at(10_000), routed: 2 }, { at: at(30 * 60_000), routed: 3 }, { at: t0 + T1 + 5000, routed: 1 }]
  const rec = C.reconcile({ bridgeRows, pluginRows, proxyRows, statusSnapshots })

  test('请求清单 ↔ 出口：paired / paired-no-usage / bridge-only / model-mismatch / untagged / orphan / resent / side', () => {
    const c = rec.counts
    assert.equal(c.paired, 2)
    assert.deepEqual(rec.ids.paired, ['b1-2', 'b1-4'])
    assert.equal(c['paired-no-usage'], 1)
    assert.deepEqual(rec.ids['paired-no-usage'], ['b1-4'])
    assert.equal(c['model-mismatch'], 1)
    assert.equal(c['bridge-only'], 2)
    assert.deepEqual(rec.ids['bridge-only'], ['b1-3', 'b1-5'], 'R4 的出口在 10 分钟窗口外')
    assert.equal(c['egress-untagged'], 1)
    assert.deepEqual(rec.ids['egress-untagged'], ['g1-6'])
    assert.equal(c['egress-orphan'], 1)
    assert.deepEqual(rec.ids['egress-orphan'], ['g1-5'])
    assert.equal(c.resent, 1)
    assert.equal(c['resent:refold'], 1)
    assert.equal(c.side, 2)
    assert.equal(c['side:egress:nudge-decide'], 1)
    assert.equal(c['side:usage'], 1)
    assert.deepEqual(rec.bySession, {
      'session-s1': { paired: 1, 'bridge-only': 1, 'paired-no-usage': 0, 'model-mismatch': 0 },
      'session-s2': { paired: 1, 'bridge-only': 1, 'paired-no-usage': 1, 'model-mismatch': 1 },
    })
  })
  test('来话：route-unpaired / route-count / landed-vs-routed / teach-strict', () => {
    const c = rec.counts
    assert.equal(c['route-unpaired'], 2)
    assert.equal(c['route-unpaired:missing'], 1)
    assert.equal(c['route-unpaired:hash'], 1)
    assert.deepEqual(rec.ids['route-unpaired'], ['b1-8', 'b1-10'])
    assert.equal(c['route-count'], 5)
    assert.equal(c['landed-vs-routed'], 1)
    assert.deepEqual(rec.ids['landed-vs-routed'], ['b1-9', 'b1-31'])
    assert.equal(c['teach-strict'], 1)
    assert.equal(c['teach-strict:dsh'], 1)
  })
  test('按开机分段（resume:true 的 writer-start 不切）', () => {
    assert.equal(rec.segments.length, 2)
    assert.deepEqual(rec.segments.map((s) => [s.start, s.routed, s.statusRouted, s.pluginSysIm]), [['b1-1', 3, 3, 3], ['b1-27', 2, 1, 1]])
    assert.equal(rec.segments[0].endAt, at(T1))
    assert.equal(rec.segments[1].endAt, null)
  })
  test('送达：deliver-unknown / deliver-interrupted / not-attempted', () => {
    const c = rec.counts
    assert.equal(c['deliver-unknown'], 1)
    assert.deepEqual(rec.ids['deliver-unknown'], ['p1-5'])
    assert.equal(c['deliver-interrupted'], 1)
    assert.deepEqual(rec.ids['deliver-interrupted'], ['b1-16'])
    assert.equal(c['not-attempted'], 3)
    assert.equal(c['not-attempted:rejected:args'], 1)
    assert.equal(c['not-attempted:queued:teach'], 1)
    assert.equal(c['not-attempted:poke:-'], 1)
  })
  test('送达（教学模式）：进队列那行、排在前面的收尾都不算收尾；每次放行各算一次尝试', () => {
    const T = 't-1120-1300'
    const run = (rows) => C.reconcile({ bridgeRows: rows }).counts['deliver-interrupted']
    // 进队列（带 callId 和教学编号）→ 放行 → 发到一半没了
    assert.equal(run([
      b(1, 'op', { ref: { layer: 'out', action: 'deliver', callId: 'cq', teachId: T }, status: 'queued', data: { reason: 'teach' } }),
      b(2, 'delivery', { ref: { layer: 'out', callId: null, teachId: T, part: { i: 0, of: 3 } } }),
    ]), 1, '放行后发到一半没了')
    // 第一次放行 unknown（有收尾），第二次放行发到一半没了
    assert.equal(run([
      b(1, 'op', { ref: { layer: 'out', action: 'deliver', callId: 'cq', teachId: T }, status: 'queued', data: { reason: 'teach' } }),
      b(2, 'delivery', { ref: { layer: 'out', callId: null, teachId: T, part: { i: 0, of: 2 } } }),
      b(3, 'op', { ref: { layer: 'out', action: 'deliver', callId: null, teachId: T }, status: 'unknown', data: { sentParts: 1, of: 2 } }),
      b(4, 'delivery', { ref: { layer: 'out', callId: null, teachId: T, part: { i: 0, of: 2 } } }),
    ]), 1, '第二次放行没收尾')
    // 两次都收尾了：0；收尾只排在 delivery 前面（lseq 小）：不算
    assert.equal(run([
      b(1, 'delivery', { ref: { layer: 'out', callId: null, teachId: T } }),
      b(2, 'op', { ref: { layer: 'out', action: 'deliver', callId: null, teachId: T }, status: 'unknown' }),
      b(3, 'delivery', { ref: { layer: 'out', callId: null, teachId: T } }),
      b(4, 'delivery', { ref: { layer: 'out', callId: null, teachId: T } }),
      b(5, 'op', { ref: { layer: 'out', action: 'deliver', callId: null, teachId: T }, status: 'sent' }),
    ]), 0, '两次都收尾')
    assert.equal(run([
      b(1, 'op', { ref: { layer: 'out', action: 'deliver', callId: null, teachId: T }, status: 'sent' }),
      b(2, 'delivery', { ref: { layer: 'out', callId: null, teachId: T } }),
    ]), 1, '收尾在前面不算')
    // 普通 im_send：收尾是 rejected / poke 不算
    assert.equal(run([
      b(1, 'delivery', { ref: { layer: 'out', callId: 'cz' } }),
      b(2, 'op', { ref: { layer: 'out', action: 'deliver', callId: 'cz' }, status: 'rejected' }),
    ]), 1, 'rejected 不算收尾')
  })
  test('seq-gap：没解释的缺口、被 op/dropped 解释的、重号', () => {
    const c = rec.counts
    assert.equal(c['seq-gap'], 2)
    assert.deepEqual(rec.ids['seq-gap'], ['b1-20..21'])
    assert.equal(c['seq-gap:dropped'], 1)
    assert.equal(c['seq-gap:dup'], 1)
  })
  test('空输入不抛，各类都是 0', () => {
    const e = C.reconcile({})
    assert.ok(Object.values(e.counts).every((n) => n === 0))
    assert.equal(e.segments.length, 1)
    assert.equal(C.reconcile(null).counts.paired, 0, 'null 当空')
  })
})

// ================================================================ 测试钩子

describe('测试钩子（FISH_LEDGER_TEST=1 才认）', () => {
  test('钩子里的 now、limits、fs 代替默认值；没有 FISH_LEDGER_TEST 就不认', () => {
    const root = mkRoot('hook')
    const cl = clock('2026-11-21T00:00:00.000Z')
    const F = makeFs()
    let opens = 0
    F.hooks.openSync = () => { opens++ }
    globalThis[C.SYM.test] = { now: cl.now, limits: { seqEvery: 2 }, fs: F }
    try {
      delete process.env.FISH_LEDGER_TEST
      const a = W({ root })
      assert.notEqual(C.readJson(path.join(root, 'bridge', 'writer.lock')).at, '2026-11-21T00:00:00.000Z', '没开钩子：用真钟')
      a.close('x')
      process.env.FISH_LEDGER_TEST = '1'
      const b = W({ root })
      assert.equal(C.readJson(path.join(root, 'bridge', 'writer.lock')).at, '2026-11-21T00:00:00.000Z')
      assert.ok(opens > 0, '用了钩子里的 fs')
      b.append('op', {})
      assert.equal(C.readJson(path.join(root, 'bridge', 'seq.json')).lseq, b.state().lseq, 'seqEvery 换成了 2')
      b.close('x')
      const before = opens
      C.readRows(C.listLedgerFiles(path.join(root, 'bridge'))[0].file)
      assert.ok(opens > before, 'readRows 也用钩子里的 fs')
      // 显式传的参数比钩子优先
      const c = W({ root, now: clock('2026-11-22T00:00:00.000Z').now })
      assert.equal(C.readJson(path.join(root, 'bridge', 'writer.lock')).at, '2026-11-22T00:00:00.000Z')
      c.close('x')
    } finally {
      delete process.env.FISH_LEDGER_TEST
      delete globalThis[C.SYM.test]
    }
  })
})

// ================================================================ readRows 的游标

describe('readRows 的增量游标停在完整行末尾', () => {
  test('半行不越过；补全以后从 end 接着读', () => {
    const dir = path.join(TMP, 'cursor')
    fs.mkdirSync(dir, { recursive: true })
    const file = path.join(dir, 'ledger-2026-11.jsonl')
    fs.writeFileSync(file, craft(1) + '\n' + craft(2) + '\n' + craft(3).slice(0, 20))
    const r1 = C.readRows(file)
    assert.deepEqual(r1.rows.map((r) => r.lseq), [1, 2])
    assert.deepEqual(r1.torn, { offset: Buffer.byteLength(craft(1) + '\n' + craft(2) + '\n'), length: 20 })
    assert.equal(r1.end, r1.torn.offset)
    fs.appendFileSync(file, craft(3).slice(20) + '\n' + craft(4) + '\n' + '\n' + '[1]\n' + '{"x":1}\n')
    const r2 = C.readRows(file, { from: r1.end })
    assert.deepEqual(r2.rows.map((r) => r.lseq), [3, 4])
    assert.deepEqual(r2.bad.map((b) => b.reason), ['empty', 'shape', 'shape'])
    assert.equal(r2.torn, null)
    assert.equal(r2.end, fs.statSync(file).size)
    const r3 = C.readRows(path.join(dir, 'missing.jsonl'))
    assert.deepEqual([r3.rows, r3.bad, r3.torn, r3.end, r3.error], [[], [], null, 0, 'ENOENT'])
  })
})

// ================================================================ 中性版：旧账里的 'cat'（0.2.0）

describe('旧账里主人的旧别名（0.2.0）', () => {
  const LEGACY = 'c' + 'at' // 旧账里的写法；新写的行不该再有它
  test('版本和常量', () => {
    assert.equal(C.VERSION, JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version)
    assert.equal(C.SCHEMA, 1)
    assert.equal(C.OWNER_ROLE, 'owner')
    assert.deepEqual([...C.LEGACY_OWNER_ROLES], [LEGACY])
    assert.ok(Object.isFrozen(C.LEGACY_OWNER_ROLES))
  })
  test('写：作者、读者里的旧别名写成 owner', () => {
    const root = mkRoot('legacy-write')
    const cl = clock()
    const w = W({ root, now: cl.now })
    const a = w.append('utterance', { ref: { layer: 'route', rpcId: 'sys-im-qq-1-1-a' }, author: LEGACY, readers: [LEGACY, 'fish', 'owner'] })
    const b = w.append('utterance', { ref: { layer: 'route', rpcId: 'sys-im-qq-1-2-m' }, author: 'qq:group:h1', readers: ['qq:group:h1', 'fish'] })
    w.close('x')
    const rows = readAll(root).rows
    const ra = rows.find((x) => x.id === a.id)
    const rb = rows.find((x) => x.id === b.id)
    assert.equal(ra.author, 'owner')
    assert.deepEqual(ra.readers, ['fish', 'owner'])
    assert.equal(rb.author, 'qq:group:h1')
    assert.deepEqual(rb.readers, ['fish', 'qq:group:h1'])
    for (const f of C.listLedgerFiles(path.join(root, 'bridge'))) assert.ok(!fs.readFileSync(f.file, 'utf8').includes('"' + LEGACY + '"'), '新写的行里没有旧别名')
  })
  test('读者代数把旧别名当 owner', () => {
    assert.deepEqual(C.unionReaders([['fish', LEGACY], ['owner']]), ['fish', 'owner'])
    assert.deepEqual(C.intersectReaders([['fish', LEGACY], ['fish', 'owner']]), ['fish', 'owner'])
    assert.deepEqual(C.intersectReaders([['fish', 'owner'], [LEGACY]]), ['fish', 'owner'])
    assert.deepEqual(C.intersectReaders([[LEGACY], ['qq:group:h1']]), ['fish'])
    assert.deepEqual(C.normReaders([LEGACY, 'owner', 'fish', 1, null, 'fish']), ['fish', 'owner'])
    assert.equal(C.normReaders('owner'), null)
    assert.equal(C.normReaderRole(LEGACY), 'owner')
    assert.equal(C.normReaderRole('qq:group:h1'), 'qq:group:h1')
  })
  test('normalizeRow：浅拷贝、不改原对象；没有旧别名就原样回同一个', () => {
    const old = { schema: 1, id: 'b1-1', kind: 'utterance', author: LEGACY, readers: [LEGACY, 'fish'], data: { envelopeReaders: ['fish', LEGACY], origin: 'route' } }
    const frozen = JSON.parse(JSON.stringify(old))
    const n = C.normalizeRow(old)
    assert.notEqual(n, old)
    assert.deepEqual(old, frozen, '原对象没动')
    assert.equal(n.author, 'owner')
    assert.deepEqual(n.readers, ['fish', 'owner'])
    assert.deepEqual(n.data, { envelopeReaders: ['fish', 'owner'], origin: 'route' })
    const fresh = { schema: 1, id: 'b1-2', kind: 'op', author: 'plugin', readers: null, data: null }
    assert.equal(C.normalizeRow(fresh), fresh)
    const onlyEnv = C.normalizeRow({ schema: 1, id: 'b1-3', kind: 'utterance', author: 'owner', readers: ['fish'], data: { envelopeReaders: [LEGACY] } })
    assert.deepEqual(onlyEnv.data.envelopeReaders, ['owner'])
    for (const x of [null, undefined, 1, 'x', []]) assert.equal(C.normalizeRow(x), null)
  })
  test('readRows：缺省原样读；normalize: true 时旧别名读成 owner', () => {
    const dir = path.join(TMP, 'legacy-read')
    fs.mkdirSync(dir, { recursive: true })
    const file = path.join(dir, 'ledger-2026-11.jsonl')
    const NL = String.fromCharCode(10)
    fs.writeFileSync(file, craft(1, { kind: 'utterance', author: LEGACY, readers: [LEGACY, 'fish'] }) + NL + craft(2, { author: 'plugin', readers: null }) + NL)
    const raw = C.readRows(file)
    assert.equal(raw.rows[0].author, LEGACY)
    const norm = C.readRows(file, { normalize: true })
    assert.equal(norm.rows[0].author, 'owner')
    assert.deepEqual(norm.rows[0].readers, ['fish', 'owner'])
    assert.equal(norm.rows[1].author, 'plugin')
    assert.equal(norm.end, raw.end)
  })
  test('分类函数只出 owner，不出旧别名', () => {
    const outs = [
      C.readersOfChat(KEY, { channel: 'qq', chat: 'private:' + OWNER_QQ, ownerPseudo: OWNER }),
      C.classifyRoute(KEY, { channel: 'qq', chat: 'private:' + OWNER_QQ, ownerPseudo: OWNER, requestId: 'sys-im-qq-1-2-a' }),
      C.classifyRoute(KEY, { channel: 'qq', chat: 'private:' + OWNER_QQ, ownerPseudo: OWNER, requestId: 'im-qq-1-2' }),
      C.classifyUserMessage(KEY, { sourceKind: 'user', clientTimeZone: 'Asia/Tokyo', blocks: 'x' }),
    ]
    for (const o of outs) assert.ok(!JSON.stringify(o).includes('"' + LEGACY + '"'))
  })
})

// ================================================================ 旧账接着写：同一本账里新旧两种行混着（0.2.0）

describe('旧账接着写（0.2.0）：0.1.x 写的行和 0.2.0 写的行在同一本账、同一个文件里', () => {
  const LEGACY = 'c' + 'at'
  const NL = String.fromCharCode(10)
  // 0.1.x 写者写出的一行：字段和顺序同 openWriter 的 buildRow，只是主人的角色键是旧别名（data 是调用方给的，照原样）
  const oldRow = (writer, lseq, kind, f = {}) => JSON.stringify({
    schema: 1, writer, epoch: 1, lseq, id: `${C.WRITERS[writer]}1-${lseq}`, kind, ref: f.ref ?? {}, data: f.data ?? null,
    author: f.author ?? null, relayer: null, readers: f.readers ?? null, readersBy: f.readersBy ?? 'n/a', occurredAt: null,
    learnedAt: f.learnedAt ?? '2026-11-19T03:00:00.000Z', derivedFrom: [], supersedes: null, status: f.status ?? null, hash: f.hash ?? null, size: null,
  })
  /** 一行里旧别名出现的位置（值是旧别名、键是旧的「主人在不在」、真挡归类是旧名）；空数组 = 没有 */
  function legacyAt(x, p = '') {
    const out = []
    if (Array.isArray(x)) x.forEach((v, i) => out.push(...legacyAt(v, `${p}[${i}]`)))
    else if (x !== null && typeof x === 'object') {
      for (const [k, v] of Object.entries(x)) {
        if (k.startsWith(LEGACY)) out.push(`${p}.${k}(键)`)
        out.push(...legacyAt(v, `${p}.${k}`))
      }
    } else if (x === LEGACY || x === LEGACY + 'Misblock' || x === LEGACY + 'PresentBlocked') out.push(p)
    return out
  }
  const H1 = 'u'.repeat(64)
  const H2 = 'v'.repeat(64)
  const G_ADDR = 'qq:group:' + C.pseudoId(KEY, 'qq:group', GROUP_QQ)

  // 旧账：桥 5 行、插件 4 行（形状照第一只线上账本里带旧别名的那几种：桥的来话 / 送达，插件的来话 / 这一轮 / 门的判定）
  function seedOld(root) {
    const bridge = [
      oldRow('bridge', 1, 'op', { ref: { layer: 'writer', action: 'writer-start', file: 'ledger-2026-11.jsonl' }, data: { lseqFrom: 1 } }),
      oldRow('bridge', 2, 'utterance', { ref: { layer: 'route', rpcId: 'sys-im-qq-1-1-a' }, author: LEGACY, readers: [LEGACY, 'fish'], readersBy: 'route', hash: H1 }),
      oldRow('bridge', 3, 'op', { ref: { layer: 'route', action: 'route', rpcId: 'sys-im-qq-1-1-a' }, status: 'routed' }),
      oldRow('bridge', 4, 'delivery', { ref: { layer: 'deliver', callId: 'c-old' }, readers: [LEGACY, 'fish'] }),
      oldRow('bridge', 5, 'op', { ref: { layer: 'deliver', action: 'deliver', callId: 'c-old' }, status: 'sent' }),
    ]
    const plugin = [
      oldRow('plugin', 1, 'op', { ref: { layer: 'writer', action: 'writer-start', file: 'ledger-2026-11.jsonl' }, data: { lseqFrom: 1 } }),
      oldRow('plugin', 2, 'utterance', { ref: { layer: 'dsh', rpcId: 'sys-im-qq-1-1-a' }, author: LEGACY, readers: [LEGACY, 'fish'], data: { origin: 'route', envelopeReaders: [LEGACY, 'fish'] }, hash: H1 }),
      oldRow('plugin', 3, 'op', { ref: { layer: 'dsh', action: 'turn' }, data: { readersUnion: [LEGACY, 'fish'], readersStrict: [LEGACY, 'fish'], mixed: false, gate: { cls: 'open', kinds: [LEGACY, 'self'], [LEGACY + 'Present']: true, single: true, uncertain: false, n: 1 } } }),
      oldRow('plugin', 4, 'gate-made', { ref: { layer: 'gate', tool: 'her_recall' }, data: { action: 'deny', kinds: [LEGACY, 'group'], [LEGACY + 'Present']: true, blockClass: LEGACY + 'PresentBlocked' } }),
    ]
    for (const [w, lines] of [['bridge', bridge], ['plugin', plugin]]) {
      writeLedger(root, 'ledger-2026-11.jsonl', lines, { writer: w })
      fs.writeFileSync(path.join(root, w, 'seq.json'), JSON.stringify({ schema: 1, writer: w, epoch: 1, lseq: lines.length, at: '2026-11-19T03:00:00.000Z' }))
    }
    return { bridge: bridge.join(NL) + NL, plugin: plugin.join(NL) + NL }
  }
  // 0.2.0 接着写：同样几种行，主人一律 'owner'
  function appendNew(root, cl, tag) {
    const bw = W({ root, now: cl.now, writer: 'bridge' })
    const pw = W({ root, now: cl.now, writer: 'plugin' })
    const rpc = `sys-im-qq-2-${tag}-a`
    bw.append('utterance', { ref: { layer: 'route', rpcId: rpc }, author: 'owner', readers: ['fish', 'owner'], readersBy: 'route', hash: H2 })
    bw.append('op', { ref: { layer: 'route', action: 'route', rpcId: rpc }, status: 'routed' })
    bw.append('utterance', { ref: { layer: 'route', rpcId: `sys-im-qq-3-${tag}-m` }, author: G_ADDR, readers: ['fish', G_ADDR], readersBy: 'route', hash: H1 })
    pw.append('utterance', { ref: { layer: 'dsh', rpcId: rpc }, author: 'owner', readers: ['fish', 'owner'], data: { origin: 'route', envelopeReaders: ['fish', 'owner'] }, hash: H2 })
    pw.append('op', { ref: { layer: 'dsh', action: 'turn' }, data: { readersUnion: ['fish', 'owner'], readersStrict: ['fish', 'owner'], mixed: false, gate: { cls: 'open', kinds: ['owner', 'self'], ownerPresent: true, single: true, uncertain: false, n: 2 } } })
    pw.append('gate-made', { ref: { layer: 'gate', tool: 'her_recall' }, data: { action: 'deny', kinds: ['group', 'owner'], ownerPresent: true, blockClass: 'ownerPresentBlocked' } })
    const st = [bw.state(), pw.state()]
    bw.close('x')
    pw.close('x')
    return st
  }

  test('接着写：lseq 从旧账的尾巴接着数、写进同一个文件，旧行在盘上一个字节不动；新行里没有旧别名', () => {
    const root = mkRoot('legacy-continue')
    const before = seedOld(root)
    const cl = clock('2026-11-20T03:00:00.000Z')
    const [bs, ps] = appendNew(root, cl, 'a')
    for (const st of [bs, ps]) assert.ok(['tail', 'seq'].includes(st.seqFrom), String(st.seqFrom))
    for (const w of ['bridge', 'plugin']) {
      const { rows, bad, torn, files } = readAll(root, w)
      assert.deepEqual(files.map((f) => f.name), ['ledger-2026-11.jsonl'], '新旧行在同一个文件里')
      assert.equal(bad.length, 0)
      assert.equal(torn.length, 0)
      assertContinuous(rows, w)
      const disk = fs.readFileSync(path.join(root, w, 'ledger-2026-11.jsonl'), 'utf8')
      assert.ok(disk.startsWith(before[w]), `${w}：旧行原样留着（不迁移、不改写）`)
      const nOld = w === 'bridge' ? 5 : 4
      assert.equal(rows[nOld].lseq, nOld + 1, `${w}：第一条新行的 lseq 接着旧账`)
      assert.equal(rows[nOld].ref.action, 'writer-start')
      assert.ok(rows.slice(0, nOld).some((r) => legacyAt(r).length > 0), `${w}：旧行里确实有旧别名`)
      for (const r of rows.slice(nOld)) assert.deepEqual(legacyAt(r), [], `${w} ${r.id}：新行里没有旧别名`)
      assert.deepEqual(C.tailSeq(path.join(root, w)), { lseq: rows.length, file: 'ledger-2026-11.jsonl', from: 'tail' })
    }
    // 再关再开一次，照样接着数
    appendNew(root, cl, 'b')
    for (const w of ['bridge', 'plugin']) assertContinuous(readAll(root, w).rows, w + ' 第二次接着写')
  })

  test('读：readRows({ normalize: true }) 读出来新旧两种行一个样；原样读时旧行照旧（normalize 只在读的人这边）', () => {
    const root = mkRoot('legacy-mixed-read')
    seedOld(root)
    appendNew(root, clock('2026-11-20T03:00:00.000Z'), 'a')
    const read = (w, normalize) => C.listLedgerFiles(path.join(root, w)).flatMap((f) => C.readRows(f.file, { normalize }).rows)
    for (const w of ['bridge', 'plugin']) {
      const raw = read(w, false)
      const norm = read(w, true)
      assert.equal(norm.length, raw.length)
      for (const r of norm) assert.deepEqual(legacyAt(r), [], `${w} ${r.id}：规整以后没有旧别名`)
      for (let i = 0; i < raw.length; i++) {
        if (legacyAt(raw[i]).length === 0) assert.equal(C.normalizeRow(raw[i]), raw[i], '新行规整时原样回同一个')
        assert.deepEqual(C.normalizeRow(norm[i]), norm[i], '规整两次和一次一样')
      }
    }
    const bn = read('bridge', true)
    const pn = read('plugin', true)
    const uttB = bn.filter((r) => r.kind === 'utterance' && r.readers.includes('owner'))
    assert.equal(uttB.length, 2, '旧的、新的主人来话各一条')
    assert.deepEqual(uttB.map((r) => [r.author, r.readers]), [['owner', ['fish', 'owner']], ['owner', ['fish', 'owner']]])
    assert.deepEqual(bn.filter((r) => r.kind === 'delivery')[0].readers, ['fish', 'owner'])
    const turns = pn.filter((r) => r.kind === 'op' && r.ref?.action === 'turn').map((r) => r.data)
    assert.equal(turns.length, 2)
    const shape = (d) => ({ u: d.readersUnion, s: d.readersStrict, k: d.gate.kinds, p: d.gate.ownerPresent, keys: Object.keys(d.gate).sort() })
    assert.deepEqual(shape(turns[0]), shape(turns[1]), '旧的这一轮和新的这一轮规整以后形状一样')
    assert.deepEqual(shape(turns[0]).u, ['fish', 'owner'])
    assert.deepEqual(shape(turns[0]).k, ['owner', 'self'])
    const gm = pn.filter((r) => r.kind === 'gate-made').map((r) => r.data)
    assert.deepEqual(gm[0], gm[1], '旧的门判定和新的规整以后逐字段一样')
    assert.deepEqual(pn.filter((r) => r.kind === 'utterance')[0].data.envelopeReaders, ['fish', 'owner'])
  })

  test('读：读者并集 / 交集、对账在新旧混着的账上照常（原样读的行直接交给它们也一样）', () => {
    const root = mkRoot('legacy-mixed-recon')
    seedOld(root)
    appendNew(root, clock('2026-11-20T03:00:00.000Z'), 'a')
    const read = (w, normalize) => C.listLedgerFiles(path.join(root, w)).flatMap((f) => C.readRows(f.file, { normalize }).rows)
    const raw = { b: read('bridge', false), p: read('plugin', false) }
    const ownerReaders = raw.b.filter((r) => r.kind === 'utterance' && r.author !== G_ADDR).map((r) => r.readers)
    assert.equal(ownerReaders.length, 2)
    assert.notDeepEqual(ownerReaders[0], ownerReaders[1], '盘上一旧一新')
    assert.deepEqual(C.unionReaders(ownerReaders), ['fish', 'owner'])
    assert.deepEqual(C.intersectReaders(ownerReaders), ['fish', 'owner'])
    assert.deepEqual(C.intersectReaders([ownerReaders[0], ['fish', G_ADDR]]), ['fish'])
    const recRaw = C.reconcile({ bridgeRows: raw.b, pluginRows: raw.p })
    const recNorm = C.reconcile({ bridgeRows: read('bridge', true), pluginRows: read('plugin', true) })
    assert.deepEqual(recRaw, recNorm, '规不规整，对账结果一样')
    assert.equal(recRaw.counts['seq-gap'], 0, '新旧交界处没有序号缺口')
    assert.equal(recRaw.counts['seq-gap:dup'] ?? 0, 0)
    assert.equal(recRaw.counts['route-count'], 2)
    assert.equal(recRaw.counts['route-unpaired'], 1, '只有那条没落地的群来话配不上（旧的主人来话、新的主人来话都配上了）')
    assert.equal(recRaw.counts['landed-vs-routed'], 0)
  })

  test('normalizeRow：data 和 data.gate 里的读者表、类别、「主人在不在」、真挡归类；不改原对象', () => {
    const P = LEGACY + 'Present'
    const row = {
      schema: 1, id: 'p1-9', kind: 'op', author: null, readers: null,
      data: { readersUnion: ['fish', LEGACY, 'owner'], readersStrict: null, kinds: [LEGACY, 'owner', 'group'], [P]: false, ownerPresent: true, blockClass: LEGACY + 'Misblock', uncertainKinds: [LEGACY], other: [LEGACY], gate: { gatedBy: [LEGACY], [P]: true, cls: 'gate' } },
    }
    const copy = structuredClone(row)
    const n = C.normalizeRow(row)
    assert.deepEqual(row, copy, '原对象不动')
    assert.deepEqual(n.data.readersUnion, ['fish', 'owner'])
    assert.equal(n.data.readersStrict, null)
    assert.deepEqual(n.data.kinds, ['group', 'owner'], '去重、排序')
    assert.equal(n.data.ownerPresent, true, '两样都有时任一为 true')
    assert.ok(!Object.hasOwn(n.data, P))
    assert.equal(n.data.blockClass, 'ownerMisblock')
    assert.deepEqual(n.data.uncertainKinds, ['owner'])
    assert.deepEqual(n.data.other, [LEGACY], '不认得的字段不碰')
    assert.deepEqual(n.data.gate, { gatedBy: ['owner'], cls: 'gate', ownerPresent: true })
    const onlyFalse = C.normalizeRow({ data: { gate: { [P]: false } } })
    assert.deepEqual(onlyFalse.data.gate, { ownerPresent: false })
    const untouched = { data: { gate: { kinds: ['group'], ownerPresent: false }, blockClass: 'uncertainBlocked' }, readers: ['fish'] }
    assert.equal(C.normalizeRow(untouched), untouched)
  })
})

// ================================================================ 不抛

describe('导出函数都不抛', () => {
  test('乱给参数', () => {
    const cyc = {}
    cyc.c = cyc
    const junk = [undefined, null, 0, -1, NaN, '', 'x', {}, [], cyc, Symbol('s'), () => 1, 10n, Buffer.alloc(3)]
    const fns = Object.entries(C).filter(([, v]) => typeof v === 'function' && v !== C.openWriter)
    // 乱给的路径（比如 'x'）是相对路径：换到临时目录里跑，别在跑测试的目录里留下文件
    const prevCwd = process.cwd()
    process.chdir(mkRoot('junk-cwd'))
    try {
      for (const [name, fn] of fns) for (const a of junk) for (const b of junk.slice(0, 8)) assert.doesNotThrow(() => fn(a, b), `${name}(${String(typeof a)}, ${String(typeof b)})`)
      for (const a of junk) assert.doesNotThrow(() => { const w = C.openWriter(a); opened.push(w); w.append(a, a); w.tick(); w.flush(); w.state(); w.close(a) })
    } finally {
      process.chdir(prevCwd)
    }
  })
})

// ================================================================ 不存原文（放最后：扫整个测试目录）

describe('不存原文：哨兵串和虚构号码 0 次', () => {
  test('三个写者用哨兵和虚构号码记一轮，再扫整个测试目录', () => {
    const root = mkRoot('privacy', { enabled: true })
    const cl = clock()
    const bw = W({ root, writer: 'bridge', now: cl.now })
    const pw = W({ root, writer: 'plugin', now: cl.now })
    const gw = W({ root, writer: 'proxy', now: cl.now })
    const key = bw.key
    const text = '（群名 · qq:group:' + GROUP_QQ + '）\n' + SENTINELS[1] + ' @' + GUEST_QQ
    const route = C.classifyRoute(key, { channel: 'qq', chat: 'group:' + GROUP_QQ, requestId: 'sys-im-qq-1794000000000-1-x', ownerPseudo: bw.meta.owner.qqPrivate, teachLines: 0 })
    const u = bw.append('utterance', { ref: { layer: 'route', channel: 'qq', chat: route.chat, rpcId: 'sys-im-qq-1794000000000-1-x', sessionId: C.sessionRef(key, 'onebot-group-' + GROUP_QQ) }, data: { gate: route.gate }, author: route.author, relayer: route.relayer, readers: route.readers, readersBy: route.readersBy, status: 'received', hash: C.utteranceHash(key, [{ type: 'text', text }]), size: { chars: text.length } })
    bw.append('delivery', { ref: { layer: 'out', address: C.pseudoAddress(key, 'qq:private:' + OWNER_QQ), callId: 'toolu_1', part: { i: 0, of: 1 }, platformIds: ['10001'] }, author: 'fish', readers: C.readersOfChat(key, { channel: 'qq', chat: 'private:' + OWNER_QQ, ownerPseudo: OWNER }).readers, readersBy: 'chat', status: 'sent', hash: C.sayHash(key, SENTINELS[3]), size: { chars: SENTINELS[3].length } })
    const cm = C.classifyUserMessage(key, { blocks: [{ type: 'text', text }], rpcId: 'sys-im-qq-1794000000000-1-x', ownerPseudo: OWNER })
    pw.append('utterance', { ref: { layer: 'dsh', sessionId: 'session-main', seq: 10, msgId: 'm1', rpcId: 'sys-im-qq-1794000000000-1-x' }, data: { origin: cm.origin, chat: cm.chat }, author: cm.author, readers: cm.readers, readersBy: cm.readersBy, hash: C.utteranceHash(key, [{ type: 'text', text }]), derivedFrom: [u.id] })
    pw.append('tool-result', { ref: { layer: 'dsh', sessionId: 'session-main', callId: 'c1', tool: 'read' }, data: { argsHash: C.argsHash(key, { file_path: 'C:/虚构/' + SENTINELS[2] }) }, hash: C.contentHash(key, [{ type: 'text', text: SENTINELS[2] + OWNER_QQ }]) })
    gw.append('request-manifest', { ref: { layer: 'egress', sid: C.sessionRef(key, 'onebot-private-' + GUEST_QQ), captureId: 'cap-1', fishReq: 'fq-1-2-3' }, data: { lane: 'main' }, hash: C.egressHash(key, Buffer.from(JSON.stringify({ messages: [SENTINELS[0], GROUP_QQ] }))) })
    for (const w of [bw, pw, gw]) w.close('x')
    assert.equal(cm.chat, route.chat)
    // 扫整个测试目录（所有组留下的文件）
    const hits = []
    const needles = [...SENTINELS, ...FAKE_NUMBERS].map((s) => [s, Buffer.from(s, 'utf8')])
    let scanned = 0
    const walk = (d) => {
      for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, ent.name)
        if (ent.isSymbolicLink()) continue
        if (ent.isDirectory()) { walk(p); continue }
        const buf = fs.readFileSync(p)
        scanned++
        for (const [s, b] of needles) if (buf.includes(b)) hits.push(`${path.relative(TMP, p)}: ${s.length}字的哨兵/号码`)
      }
    }
    walk(TMP)
    assert.ok(scanned > 50, `扫了 ${scanned} 个文件`)
    assert.deepEqual(hits, [])
    // 账里也没有绝对路径（只有文件名）
    for (const wr of ['bridge', 'plugin', 'proxy']) {
      for (const f of C.listLedgerFiles(path.join(root, wr))) {
        const s = fs.readFileSync(f.file, 'utf8')
        assert.ok(!s.includes(TMP) && !s.includes(TMP.split(path.sep).join('/')) && !s.includes(JSON.stringify(TMP).slice(1, -1)), '账里不出现绝对路径')
      }
    }
  })
})
