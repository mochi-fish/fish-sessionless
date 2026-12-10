// stranger.test.mjs —— 陌生人从 npm 装上、什么都没配时，插件必须安全（0.2.4）：
//   不写任何文件、门按 off 不挡、不为 url-public 问 DNS、不改 her_recall / her_diary 的结果；
//   两个依赖能从 node_modules 里按裸名找到（嵌套布局，仓库布局那条路走不到）。
// 每一遍都在子进程里跑（家目录指到临时目录、FISH_* / DSH_* 环境变量全清掉），子进程挂 netguard 记 DNS。
import { test, describe, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PKG_DIR = path.resolve(HERE, '..')
const PKGS = path.resolve(PKG_DIR, '..')
const NETGUARD = path.resolve(PKGS, '..', 'tools', 'netguard.mjs')
const FIXTURE = path.join(HERE, 'fixtures', 'stranger-run.mjs')
const AUD_VERSION = JSON.parse(fs.readFileSync(path.join(PKGS, 'audience', 'package.json'), 'utf8')).version
const FALLBACK = '这一轮的权限拿不到或没有记录，没拿到不等于没有'

const WIN = process.platform === 'win32'
const ck = (p) => (WIN ? path.resolve(p).toLowerCase() : path.resolve(p))
const under = (p, dir) => ck(p) === ck(dir) || ck(p).startsWith(ck(dir) + path.sep)
const REAL_HOME = os.userInfo().homedir
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fish-ledger-stranger-test-'))
for (const bad of [path.join(REAL_HOME, '.dsh-fish-ledger'), path.join(REAL_HOME, '.dsh'), path.join(REAL_HOME, '.dsh-fish')]) {
  assert.ok(!under(TMP, bad), '临时目录不许落在真实运行目录下')
}
after(() => { if (process.env.KEEP !== '1') fs.rmSync(TMP, { recursive: true, force: true }) })

const copyPkg = (srcDir, destDir, files) => {
  fs.mkdirSync(destDir, { recursive: true })
  for (const f of ['package.json', ...files]) fs.copyFileSync(path.join(srcDir, f), path.join(destDir, f))
}

/** 搭一个「世界」：假家目录（里面有陪伴体的工作区）+ 一个装了插件的 node_modules。layout 'nested' | 'hoisted'。
 * withConfig：把 @mochi-fish/config 也装上（0.2.5 的身份配置模式要它）。 */
let n = 0
function makeWorld(layout, { withConfig = false } = {}) {
  const world = path.join(TMP, `w${++n}-${layout}`)
  const home = path.join(world, 'home')
  const herCwd = path.join(home, '.dsh-fish', 'home')
  fs.mkdirSync(herCwd, { recursive: true })
  const nm = path.join(world, 'app', 'node_modules', '@mochi-fish')
  const plugin = path.join(nm, 'fish-ledger')
  copyPkg(PKG_DIR, plugin, ['index.mjs'])
  const depBase = layout === 'nested' ? path.join(plugin, 'node_modules', '@mochi-fish') : nm
  copyPkg(path.join(PKGS, 'ledger-core'), path.join(depBase, 'ledger-core'), ['ledger-core.mjs', 'fact-store.mjs', 'drift-scanner.mjs'])
  copyPkg(path.join(PKGS, 'audience'), path.join(depBase, 'audience'), ['audience.mjs'])
  if (withConfig) copyPkg(path.join(PKGS, 'config'), path.join(depBase, 'config'), ['index.mjs'])
  return { world, home, herCwd, pluginPath: path.join(plugin, 'index.mjs') }
}

function snapshot(root) {
  const out = []
  const walk = (d) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(d, ent.name)
      const st = fs.lstatSync(p)
      out.push(`${path.relative(root, p)}|${ent.isDirectory() ? 'd' : st.size}|${ent.isDirectory() ? '' : st.mtimeMs}`)
      if (ent.isDirectory()) walk(p)
    }
  }
  walk(root)
  return out
}

function run(w, extraEnv = {}) {
  const env = {}
  for (const [k, v] of Object.entries(process.env)) if (!/^(FISH_|DSH_|NETGUARD_|OFFLINE_GUARD_)/i.test(k)) env[k] = v
  env.HOME = w.home
  env.USERPROFILE = w.home
  env.FISH_LEDGER_TEST = '1' // 只为拿门的状态（测试钩子）；不给 lookup，真要问 DNS 会被 netguard 记下来
  const logDir = fs.mkdtempSync(path.join(TMP, 'log-'))
  const log = path.join(logDir, 'netguard.log')
  env.NETGUARD_LOG = log
  Object.assign(env, extraEnv)
  const guard = fs.existsSync(NETGUARD) ? ['--import', pathToFileURL(NETGUARD).href] : []
  const r = spawnSync(process.execPath, [...guard, FIXTURE, w.pluginPath, w.herCwd], { env, encoding: 'utf8', timeout: 60000, cwd: w.world })
  assert.equal(r.status, 0, `子进程退出码 ${r.status}：${String(r.stderr).slice(0, 800)}`)
  const line = String(r.stdout).trim().split('\n').pop()
  const out = JSON.parse(line)
  out.dnsLog = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim() : ''
  out.guarded = guard.length > 0
  return out
}

function ledgerRootIn(w, { gate } = {}) {
  const root = path.join(w.world, 'ledger')
  fs.mkdirSync(root)
  const meta = { schema: 1, epoch: 1, createdAt: '2026-01-01T00:00:00.000Z', tzOffsetMin: 0, by: 'test', owner: { qqPrivate: 'h0123456789abcdef' } }
  fs.writeFileSync(path.join(root, 'meta.json'), JSON.stringify(meta) + '\n')
  fs.writeFileSync(path.join(root, 'salt'), '11'.repeat(32) + '\n')
  if (gate !== undefined) fs.writeFileSync(path.join(root, 'gate.json'), JSON.stringify(gate) + '\n')
  return root
}

describe('fish-ledger 0.2.4：npm 装上、什么都没配时', () => {
  test('嵌套布局、没有任何配置：裸名找到 audience，门 off 不挡，不问 DNS，结果原样，一个文件都不写', () => {
    const w = makeWorld('nested')
    const before = snapshot(w.world)
    const out = run(w)
    assert.deepEqual(snapshot(w.world), before, '世界里不许多出或改动任何文件')
    assert.equal(out.status.audience, AUD_VERSION, 'audience 从嵌套的 node_modules 按裸名载上')
    assert.equal(out.status.mode, 'off')
    assert.equal(out.status.source, 'not-live')
    assert.equal(out.status.root, 'not-live')
    assert.equal(out.status.denied, 0)
    for (const [k, v] of Object.entries(out.pre)) assert.equal(v, 'allow', `${k} 不挡`)
    assert.deepEqual(out.postSame, { her_recall: true, her_diary: true }, '工具结果一个字不改')
    assert.equal(out.status.endogenousChecked, 0)
    if (out.guarded) assert.equal(out.dnsLog, '', '门 off 时不为 url-public 问 DNS')
  })

  test('只给 FISH_LEDGER_DIR、根下没有 gate.json：账照记（核心按裸名载上），门 off，内生过滤不做', () => {
    const w = makeWorld('nested')
    const root = ledgerRootIn(w)
    const hb = path.join(root, 'plugin', 'heartbeat.json')
    const homeBefore = snapshot(w.home)
    const appBefore = snapshot(path.join(w.world, 'app'))
    const out = run(w, { FISH_LEDGER_DIR: root, STRANGER_WAIT_FILE: hb })
    assert.equal(out.waitFile, true, '心跳文件写出来了：ledger-core 从嵌套的 node_modules 按裸名载上')
    assert.equal(out.status.mode, 'off')
    assert.equal(out.status.source, 'not-live')
    assert.equal(out.status.root, 'env')
    assert.deepEqual(out.postSame, { her_recall: true, her_diary: true })
    assert.equal(out.status.endogenousChecked, 0)
    assert.deepEqual(snapshot(w.home), homeBefore, '家目录下不许多出或改动东西（只写账本根）')
    assert.deepEqual(snapshot(path.join(w.world, 'app')), appBefore, '包目录不许改')
  })

  test('平铺布局、根下有 gate.json（off 档）：算配过，内生过滤照做（群轮把她的私密结果换成说明）', () => {
    const w = makeWorld('hoisted')
    const root = ledgerRootIn(w, { gate: { schema: 1, mode: 'off' } })
    const out = run(w, { FISH_LEDGER_DIR: root, STRANGER_WAIT_FILE: path.join(root, 'plugin', 'heartbeat.json') })
    assert.equal(out.status.audience, AUD_VERSION)
    assert.equal(out.status.mode, 'off')
    assert.equal(out.status.source, 'gate.json')
    assert.ok(out.status.endogenousChecked >= 2, '配过以后两样都过了内生过滤')
    assert.equal(out.postText.her_diary, FALLBACK, '群轮里 her_diary 换成说明')
    assert.equal(out.postSame.her_recall, false, '没有读者索引的行被剥掉')
    for (const [k, v] of Object.entries(out.pre)) assert.equal(v, 'allow', `${k}：off 档 pre 不挡`)
  })
})

/** 一份编的身份配置（号都是假号段）；ledgerRoot 给了就写进去。回文件路径 */
function identityIn(w, { ledgerRoot, raw } = {}) {
  const file = path.join(w.world, 'identity.json')
  const doc = {
    schema: 2,
    owner: { ids: { qq: ['10001'] } },
    companion: { name: '大肥鱼', ids: { qq: ['20000'] } },
    ...(ledgerRoot === undefined ? {} : { ledgerRoot }),
    bridge: {},
  }
  fs.writeFileSync(file, raw ?? JSON.stringify(doc) + '\n')
  return file
}

describe('fish-ledger 0.2.5：身份配置模式（和桥一起装）', () => {
  test('FISH_IDENTITY_FILE 指的配置写了 ledgerRoot、根下没有 gate.json：根用配置的，按线上算（门 enforce、算配过、内生过滤照做），账写进那个根', () => {
    const w = makeWorld('nested', { withConfig: true })
    const root = ledgerRootIn(w)
    const file = identityIn(w, { ledgerRoot: root })
    const homeBefore = snapshot(w.home)
    const out = run(w, { FISH_IDENTITY_FILE: file, STRANGER_WAIT_FILE: path.join(root, 'plugin', 'heartbeat.json') })
    assert.equal(out.waitFile, true, '心跳写进配置给的根')
    assert.deepEqual(out.status.identity, { from: 'env', state: 'ok' })
    assert.equal(out.status.root, 'identity')
    assert.equal(out.status.mode, 'enforce')
    assert.equal(out.status.source, 'default-live')
    assert.equal(out.pre.her_diary, 'deny', '群轮里 enforce 挡')
    assert.deepEqual(out.postSame, { her_recall: false, her_diary: false }, '挡下的结果换成门的说明')
    assert.deepEqual(snapshot(w.home), homeBefore, '家目录下不多东西（根在配置给的地方）')
  })

  test('插件配置 identityFile 优先于环境变量；配置没写 ledgerRoot：落到缺省根 <家目录>/.dsh-fish-ledger', () => {
    const w = makeWorld('hoisted', { withConfig: true })
    const file = identityIn(w)
    const def = path.join(w.home, '.dsh-fish-ledger')
    fs.mkdirSync(def)
    fs.writeFileSync(path.join(def, 'gate.json'), JSON.stringify({ schema: 1, mode: 'audit' }) + '\n')
    const out = run(w, { FISH_IDENTITY_FILE: path.join(w.world, 'no-such.json'), STRANGER_PLUGIN_CONFIG: JSON.stringify({ identityFile: file }) })
    assert.deepEqual(out.status.identity, { from: 'config', state: 'ok' })
    assert.equal(out.status.root, 'default')
    assert.equal(out.status.mode, 'audit', '读的是缺省根下的 gate.json')
    assert.equal(out.status.source, 'gate.json')
    for (const [k, v] of Object.entries(out.pre)) assert.equal(v, 'allow', `${k}：audit 档 pre 只记不挡`)
    assert.ok(out.status.endogenousChecked >= 2, '门配过：内生过滤照做')
    assert.equal(out.postText.her_diary, FALLBACK, '群轮里 her_diary 换成说明')
  })

  test('缺省根不在：门 enforce（no-root），不建根、不写文件', () => {
    const w = makeWorld('nested', { withConfig: true })
    const file = identityIn(w)
    const before = snapshot(w.world)
    const out = run(w, { FISH_IDENTITY_FILE: file })
    assert.deepEqual(snapshot(w.world), before, '世界里不许多出或改动任何文件')
    assert.equal(out.status.root, 'default')
    assert.equal(out.status.mode, 'enforce')
    assert.equal(out.status.source, 'no-root')
    assert.equal(out.pre.her_diary, 'deny')
    assert.deepEqual(out.postSame, { her_recall: false, her_diary: false })
  })

  test('出错都往严里错：配置读不出、插件配置的 identityFile 不是字符串、FISH_LEDGER_DIR 和配置的根对不上、config 包不在', () => {
    const cases = [
      { name: 'bad-json', world: { withConfig: true }, env: (w) => ({ FISH_IDENTITY_FILE: identityIn(w, { raw: '{' }) }), state: (s) => s !== 'ok', root: 'default' },
      { name: 'bad-config', world: { withConfig: true }, env: () => ({ STRANGER_PLUGIN_CONFIG: JSON.stringify({ identityFile: 5 }) }), state: (s) => s === 'bad-config', root: 'no-config' },
      { name: 'conflict', world: { withConfig: true }, env: (w) => ({ FISH_IDENTITY_FILE: identityIn(w, { ledgerRoot: path.join(w.world, 'ledger-a') }), FISH_LEDGER_DIR: path.join(w.world, 'ledger-b') }), state: (s) => s === 'ok', root: 'conflict' },
      { name: 'no-config-pkg', world: {}, env: (w) => ({ FISH_IDENTITY_FILE: identityIn(w) }), state: (s) => s === 'no-config', root: 'no-config' },
    ]
    for (const c of cases) {
      const w = makeWorld('nested', c.world)
      const env = c.env(w)
      const out = run(w, env)
      assert.ok(c.state(out.status.identity?.state), `${c.name}：identity.state ${out.status.identity?.state}`)
      assert.equal(out.status.root, c.root, c.name)
      assert.equal(out.status.mode, 'enforce', c.name)
      assert.equal(out.pre.her_diary, 'deny', c.name)
      assert.deepEqual(out.postSame, { her_recall: false, her_diary: false }, c.name)
    }
  })

  test('什么都不配时照旧（身份配置模式只在给了 identityFile / FISH_IDENTITY_FILE 时进）：装了 config 包也一样', () => {
    const w = makeWorld('nested', { withConfig: true })
    const before = snapshot(w.world)
    const out = run(w)
    assert.deepEqual(snapshot(w.world), before)
    assert.equal(out.status.identity, null)
    assert.equal(out.status.mode, 'off')
    assert.equal(out.status.root, 'not-live')
    assert.deepEqual(out.postSame, { her_recall: true, her_diary: true })
  })
})
