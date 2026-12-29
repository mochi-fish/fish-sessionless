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
import { pseudoId } from '../../ledger-core/ledger-core.mjs'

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
  copyPkg(path.join(PKGS, 'ledger-core'), path.join(depBase, 'ledger-core'), ['ledger-core.mjs', 'fact-store.mjs', 'fact-rank.mjs', 'en-forms.mjs', 'drift-scanner.mjs'])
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
  out.stderr = String(r.stderr)
  return out
}

function ledgerRootIn(w, { gate, owner = 'h0123456789abcdef' } = {}) {
  const root = path.join(w.world, 'ledger')
  fs.mkdirSync(root)
  const meta = { schema: 1, epoch: 1, createdAt: '2026-01-01T00:00:00.000Z', tzOffsetMin: 0, by: 'test', owner: { qqPrivate: owner } }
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

describe('fish-ledger 0.3.0：她的家在哪', () => {
  /** 她的数据目录搬到别处：缺省那个位置没有了，群里来的一轮在新家里 */
  function movedWorld() {
    const w = makeWorld('nested', { withConfig: true })
    fs.rmSync(path.join(w.home, '.dsh-fish'), { recursive: true })
    const data = path.join(w.world, '搬过的 家')
    w.herCwd = path.join(data, 'home')
    fs.mkdirSync(w.herCwd, { recursive: true })
    w.data = data
    w.env = { FISH_IDENTITY_FILE: identityIn(w) }
    return w
  }
  const guarded = (out, w) => {
    assert.equal(out.pre.her_diary, 'deny', '认得是她的会话，群轮照挡')
    assert.equal(out.fishHome, w.herCwd)
    assert.ok(!out.log.some((l) => l.text.includes('没找到她的家')))
  }

  test('照 dsh-fish 搬家时记的位置找（缺省的指针文件、DSH_FISH_LOCATION）', () => {
    const w = movedWorld()
    fs.writeFileSync(path.join(w.home, '.dsh-fish-location.json'), '\ufeff' + JSON.stringify({ root: ` ${w.data} ` }))
    guarded(run(w, w.env), w)
    const w2 = movedWorld()
    const at = path.join(w2.world, 'where.json')
    fs.writeFileSync(at, JSON.stringify({ root: w2.data }))
    guarded(run(w2, { ...w2.env, DSH_FISH_LOCATION: at }), w2)
  })

  test('插件配置的 fishHome：写 home 那一层（和桥一样）、写数据目录、~/ 开头都行，而且比指针文件优先', () => {
    for (const spell of [(w) => w.herCwd, (w) => w.data, (w) => '~/' + path.relative(w.home, w.herCwd)]) {
      const w = movedWorld()
      fs.writeFileSync(path.join(w.data, 'home.json'), '{"sessionId":"session-x"}')
      fs.writeFileSync(path.join(w.home, '.dsh-fish-location.json'), JSON.stringify({ root: path.join(w.world, 'old') }))
      guarded(run(w, { ...w.env, STRANGER_PLUGIN_CONFIG: JSON.stringify({ fishHome: spell(w) }) }), w)
    }
  })

  test('她在自己家里放 home.json 或 home 目录，家也不会认到更深一层去', () => {
    const w = movedWorld()
    fs.writeFileSync(path.join(w.data, 'home.json'), '{}')
    fs.writeFileSync(path.join(w.herCwd, 'home.json'), '{}')
    fs.mkdirSync(path.join(w.herCwd, 'home'))
    guarded(run(w, { ...w.env, STRANGER_PLUGIN_CONFIG: JSON.stringify({ fishHome: w.herCwd }) }), w)
  })

  test('数据目录是个链接：宿主记的 cwd 是真地址，家里、家下面的都认；只是名字开头一样的不认', () => {
    const w = makeWorld('nested', { withConfig: true })
    const real = path.join(w.world, '别的 盘')
    fs.renameSync(path.join(w.home, '.dsh-fish'), real)
    fs.symlinkSync(real, path.join(w.home, '.dsh-fish'), 'junction')
    const env = { FISH_IDENTITY_FILE: identityIn(w) }
    const at = (...sub) => {
      w.herCwd = path.join(fs.realpathSync.native(real), ...sub)
      fs.mkdirSync(w.herCwd, { recursive: true })
      return run(w, env)
    }
    for (const sub of [['home'], ['home', '下面']]) {
      const out = at(...sub)
      assert.equal(out.pre.her_diary, 'deny', sub.join('/'))
      assert.ok(out.status.denied > 0)
    }
    for (const sub of [['home2'], []]) assert.equal(at(...sub).status.denied, 0, '不是她的会话：' + sub.join('/'))
  })

  const INSTALLED = JSON.stringify([{ name: '@mochi-fish/fish-ledger' }, { name: '@ssamurias/dsh-fish' }])
  test('装了 dsh-fish，家却不在：日志里、终端上都说一声在哪找的、怎么指；fishHome 写错了也说', () => {
    const w = movedWorld()
    w.env.STRANGER_ENTRIES = INSTALLED
    const out = run(w, w.env)
    assert.equal(out.pre.her_diary, 'allow', '认不出是她的会话')
    const l = out.log.filter((x) => x.text.includes('没找到她的家'))
    assert.equal(l.length, 1)
    assert.ok(!out.firstLog.some((x) => x.text.includes('没找到她的家')), 'dsh-fish 头一回启动，家建得比我们晚：先不说')
    const late = run(w, { ...w.env, STRANGER_LATE_HOME: path.join(w.home, '.dsh-fish', 'home') })
    assert.ok(!late.log.some((x) => x.text.includes('没找到她的家')))
    fs.rmSync(path.join(w.home, '.dsh-fish'), { recursive: true })
    assert.equal(l[0].level, 'warn')
    assert.ok(l[0].text.includes(path.join('~', '.dsh-fish', 'home')) && l[0].text.includes('fishHome'))
    assert.ok(out.stderr.includes('没找到她的家'), '终端上也看得到')
    const bad = run(w, { ...w.env, STRANGER_PLUGIN_CONFIG: JSON.stringify({ fishHome: 'fish/home' }) })
    assert.ok(bad.log.some((x) => x.level === 'warn' && x.text.includes('fishHome 没用上')))
  })

  test('没装 dsh-fish、停用了、插件列表读不到：没有家是正常的，只进宿主日志，不上终端', () => {
    const cases = [
      ['没装', JSON.stringify([{ name: '@mochi-fish/fish-ledger' }]), '没装 dsh-fish，或者停用了'],
      ['停用了', JSON.stringify([{ name: '@ssamurias/dsh-fish', disabled: true }]), '没装 dsh-fish，或者停用了'],
      ['读不到', undefined, '没装 dsh-fish 的不用管'],
    ]
    for (const [what, entries, part] of cases) {
      const w = movedWorld()
      const out = run(w, { ...w.env, ...(entries && { STRANGER_ENTRIES: entries }) })
      const l = out.log.filter((x) => x.text.includes('没找到她的家'))
      assert.equal(l.length, 1, what)
      assert.equal(l[0].level, 'info', what)
      assert.ok(l[0].text.includes(part), what)
      assert.ok(!out.stderr.includes('没找到她的家'), what)
    }
  })
})

describe('fish-ledger 0.3.0：起来以后在宿主日志里说清楚', () => {
  const said = (out, part) => out.log.filter((l) => l.text.includes(part))
  /** 路径里不带家目录全名，也没有身份文件里的号 */
  const clean = (w, out) => {
    for (const l of out.log) assert.ok(l.text.startsWith('[fish-ledger] ') && !l.text.includes(w.home) && !/10001|20000/.test(l.text), l.text)
  }

  test('什么都没配：说门没开是因为没有身份配置、怎么补；一样的话只说一次', () => {
    const w = makeWorld('nested')
    const out = run(w)
    const gate = said(out, '门没开，因为没有身份配置')
    assert.equal(gate.length, 1)
    assert.equal(gate[0].level, 'warn')
    for (const s of ['identityFile', 'FISH_IDENTITY_FILE', 'id: fish-ledger', 'cordis.patch.yml']) assert.ok(gate[0].text.includes(s), s)
    assert.deepEqual(said(out, '不记账').map((l) => l.level), ['info'])
    assert.equal(out.log.length, 2)
    assert.ok(out.stderr.includes(gate[0].text), '要人动手的那句，终端上也看得到')
    assert.ok(!out.stderr.includes('不记账'), '别的不往终端写')
    clean(w, out)
  })

  test('都配好了：门开着、记到哪，没有一条警告', () => {
    const w = makeWorld('nested', { withConfig: true })
    const root = ledgerRootIn(w, { owner: pseudoId(Buffer.from('11'.repeat(32), 'hex'), 'qq:private', '10001') })
    const out = run(w, { FISH_IDENTITY_FILE: identityIn(w, { ledgerRoot: root }) })
    assert.deepEqual(out.log.map((l) => l.level), ['info', 'info'])
    assert.equal(said(out, '门开着').length, 1)
    assert.equal(said(out, '记账到 ' + root).length, 1)
    clean(w, out)
  })

  test('账本主人和身份里的对不上：说一声；两边都没有 QQ 算对得上，只有一边没有不算', () => {
    const mine = pseudoId(Buffer.from('11'.repeat(32), 'hex'), 'qq:private', '10001')
    for (const [owner, ids, ok] of [['h0123456789abcdef', { qq: ['10001'] }, false], [null, { qq: ['10001'] }, false], [mine, { telegram: ['10001'] }, false], [null, { telegram: ['10001'] }, true]]) {
      const w = makeWorld('nested', { withConfig: true })
      const root = ledgerRootIn(w, { owner })
      const raw = JSON.stringify({ schema: 2, owner: { ids }, ledgerRoot: root })
      const out = run(w, { FISH_IDENTITY_FILE: identityIn(w, { raw }) })
      assert.equal(said(out, '记账到').length, 1, '账照记')
      assert.equal(said(out, '对不上').length, ok ? 0 : 1, JSON.stringify([owner, ids]))
      clean(w, out)
    }
  })

  test('身份那一步整个没走成：说不记账，不说去别处找了账本，也不再劝人写 ledgerRoot', () => {
    for (const lose of [(w) => { fs.rmSync(path.join(path.dirname(w.pluginPath), 'node_modules', '@mochi-fish', 'config'), { recursive: true }) }, null]) {
      const w = makeWorld('nested', { withConfig: true })
      const env = { FISH_IDENTITY_FILE: identityIn(w, { ledgerRoot: ledgerRootIn(w) }) }
      lose?.(w)
      const out = run(w, lose === null ? { STRANGER_PLUGIN_CONFIG: '{"identityFile":""}' } : env)
      const id = said(out, '身份配置没用上')
      assert.equal(id.length, 1)
      assert.ok(id[0].text.includes('门照样挡，不记账') && !id[0].text.includes('按没写 ledgerRoot 找'), id[0].text)
      assert.equal(said(out, '没给账本目录').length, 0)
      assert.equal(out.pre.her_diary, 'deny')
      clean(w, out)
    }
  })

  test('没开起来的每一种都说缺什么、怎么补', () => {
    const drop = (name) => (w) => { fs.rmSync(path.join(path.dirname(w.pluginPath), 'node_modules', '@mochi-fish', name), { recursive: true }) }
    const cases = [
      { name: '账本目录不在', id: (w) => ({ ledgerRoot: path.join(w.world, 'ledger') }), want: ['不记账：账本目录不在', 'fish-ledger-init', '找回来'] },
      { name: '没有 salt', id: (w) => ({ ledgerRoot: ledgerRootIn(w) }), prep: (w) => fs.rmSync(path.join(w.world, 'ledger', 'salt')), want: ['salt 不在', '备份'] },
      { name: '没有 meta', id: (w) => ({ ledgerRoot: ledgerRootIn(w) }), prep: (w) => fs.rmSync(path.join(w.world, 'ledger', 'meta.json')), want: ['meta.json 不在', '备份'] },
      { name: 'off 文件', id: (w) => ({ ledgerRoot: ledgerRootIn(w) }), prep: (w) => fs.writeFileSync(path.join(w.world, 'ledger', 'off'), ''), want: ['off 文件'] },
      { name: '两处根不一样', id: (w) => ({ ledgerRoot: path.join(w.world, 'a') }), env: (w) => ({ FISH_LEDGER_DIR: path.join(w.world, 'b') }), want: ['FISH_LEDGER_DIR 和身份文件里的 ledgerRoot'] },
      { name: '相对路径', id: () => ({}), env: () => ({ FISH_LEDGER_DIR: 'x/y' }), want: ['FISH_LEDGER_DIR 要写绝对路径'] },
      { name: '身份写坏了', id: () => ({ raw: JSON.stringify({ schema: 2, owner: { ids: { qq: [10001] } } }) }), want: ['身份配置没用上', '有几处写得不对', 'owner.ids.qq[0]'] },
      { name: '身份不是 JSON', id: () => ({ raw: '{' }), want: ['不是合格的 JSON'] },
      { name: 'gate.json 读不懂', id: (w) => ({ ledgerRoot: ledgerRootIn(w) }), prep: (w) => fs.writeFileSync(path.join(w.world, 'ledger', 'gate.json'), '{'), want: ['gate.json 读不懂，先按真挡来'] },
      { name: '没有 audience', id: () => ({}), prep: drop('audience'), want: ['门没开：载不上 @mochi-fish/audience', 'dsh plugin --profile'] },
      { name: '没有核心', id: () => ({}), prep: drop('ledger-core'), want: ['不记账：@mochi-fish/ledger-core 载不上', 'dsh plugin --profile'] },
      { name: '没有 config', id: () => ({}), prep: drop('config'), want: ['身份配置没用上', '@mochi-fish/config 载不上'] },
    ]
    for (const c of cases) {
      const w = makeWorld('nested', { withConfig: true })
      const file = identityIn(w, c.id(w))
      c.prep?.(w)
      const out = run(w, { FISH_IDENTITY_FILE: file, ...c.env?.(w) })
      const all = out.log.map((l) => l.text).join('\n')
      for (const s of c.want) assert.ok(all.includes(s), `${c.name}：要有「${s}」，实际是\n${all}`)
      clean(w, out)
    }
  })
})
