// 临时 profile，故意放假凭据、坏 YAML 和会抛错的插件入口。检查器只能读配置。
import { test } from 'node:test'
import { pseudoId } from '../../packages/ledger-core/ledger-core.mjs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const cli = fileURLToPath(new URL('../profile-check.mjs', import.meta.url))
const fish = '@ssamurias/dsh-fish'
const bridge = '@mochi-fish/fish-bridge'
const ledger = '@mochi-fish/fish-ledger'
const tc = '@mochi-fish/trillion-context'
const insert = (name, id = name.split('/').at(-1)) => "- insert:\n    - id: " + id + "\n      name: '" + name + "'\n"

function fixture (t, packages, host = '0.3.0-rc.1') {
  const dir = mkdtempSync(join(tmpdir(), 'fish-profile-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const home = join(dir, '.dsh')
  const profile = join(home, 'profiles', 'trial')
  const env = { DSH_HOME: home, HOME: dir, USERPROFILE: dir, PATH: process.env.PATH, SystemRoot: process.env.SystemRoot }
  const write = (file, x) => {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, typeof x === 'string' ? x : JSON.stringify(x))
  }
  const bundles = packages.filter(p => p !== bridge)
  write(join(profile, 'package.json'), { dependencies: Object.fromEntries(packages.map(p => [p, '1.0.0'])), dsh: { profile: { bundles } } })
  for (const name of packages) {
    const base = join(profile, 'node_modules', name)
    const file = name === tc ? 'dsh.bundle.patch.yml' : 'cordis.patch.yml'
    write(join(base, 'package.json'), { name, version: '1.0.0', engines: { dsh: '>=0.2.2-rc.5 <0.3.1-0' }, dsh: name === bridge ? {} : { bundle: { patch: './' + file } } })
    write(join(base, 'index.js'), "throw new Error('SECRET_FIXTURE')")
    if (name !== bridge) write(join(base, file), insert(name) + (name === tc
      ? insert(name + '/dsh-compaction-gate', 'trillion-context-compaction-gate') + '- id: preset-standard\n  inject: [trillionBasicCompactionPolicy]\n'
      : ''))
  }
  const run = (patch = '', code = 0) => {
    write(join(profile, 'cordis.patch.yml'), patch)
    const res = spawnSync(process.execPath, [cli, '--profile', 'trial', '--dsh-version', host], { env, encoding: 'utf8' })
    const output = res.stdout + res.stderr
    assert.doesNotMatch(output, /SECRET_FIXTURE|10000034|(?:node:internal|at file:)/)
    assert.equal(res.status, code, output)
    return output
  }
  return { dir, home, profile, write, run, env }
}

test('只装本体或压缩都成立，关掉和覆写不算重复', t => {
  const a = fixture(t, [fish])
  const text = a.run('- id: dsh-fish\n  config: { extra: !!js "SECRET_FIXTURE" }\n')
  assert.match(text, /dsh-fish.*启用/)
  assert.doesNotMatch(text, /缺少|必须安装/)
  assert.match(a.run(insert(bridge), 1), /fish-bridge.*安装副本/)
  assert.match(a.run(insert(bridge) + '      disabled: true\n'), /fish-bridge.*已停用/)
  assert.match(fixture(t, [tc]).run(), /trillion-context.*启用/)
  const b = fixture(t, [fish, tc, 'billion-context'])
  assert.match(b.run('', 1), /压缩.*冲突/)
  b.write(join(b.home, 'cordis.patch.yml'), '- id: billion-context\n  disabled: true\n')
  assert.match(b.run(), /billion-context.*停用/)
  assert.match(b.run('- id: trillion-context-compaction-gate\n  disabled: true\n', 1), /compaction-gate/)
})

test('从 billion 换过来，旧路径、留在 bundle 里的 gate 或覆盖 inject 的补丁仍会影响预设', t => {
  const current = fixture(t, [tc])
  assert.match(current.run(insert('file:///offline/billion.js', 'bili-native'), 1), /压缩.*冲突/)
  const override = '- id: preset-standard\n  inject: [custom]\n'
  assert.match(current.run(override, 1), /inject/)
  current.write(join(current.home, 'cordis.patch.yml'), '- id: preset-standard\n  inject: [custom, trillionBasicCompactionPolicy]\n')
  current.run(override)
  const both = fixture(t, [tc, 'billion-context'])
  const old = join(both.profile, 'node_modules', 'billion-context', 'cordis.patch.yml')
  both.write(old, insert('billion-context', 'bili-native') + insert('billion-context/dsh-compaction-gate', 'bili-compaction-gate'))
  assert.match(both.run('- id: bili-native\n  disabled: true\n', 1), /压缩.*冲突.*bundle/)
  assert.match(both.run('- id: bili-compaction-gate\n  disabled: true\n', 1), /bili-compaction-gate/)
})

test('手动启用桥、旧名字和路径重复、跨文件身份、迁移丢失的账本', t => {
  const { dir, env, run, write } = fixture(t, [fish, bridge, ledger])
  assert.match(run(), /fish-bridge.*insert/)
  const old = insert('file:///offline/local-bridge.mjs', 'local-bridge')
  const active = insert(bridge)
  assert.match(run(active + old, 1), /fish-bridge.*重复/)
  const identity = join(dir, 'identity.json')
  const root = join(dir, 'evidence')
  write(identity, { schema: 2, owner: { ids: { qq: ['10000034'] } }, ledgerRoot: root, bridge: {} })
  assert.match(run(active + '      config: { identityFile: ' + JSON.stringify(identity) + ' }\n', 1), /同一份.*身份/)
  env.FISH_IDENTITY_FILE = identity
  assert.match(run(active), /meta.json.*salt/)
  env.FISH_LEDGER_DIR = join(dir, 'old-ledger')
  assert.match(run(active, 1), /FISH_LEDGER_DIR/)
  delete env.FISH_LEDGER_DIR
  write(join(root, 'meta.json'), { schema: 1, epoch: 1, tzOffsetMin: 0, owner: { qqPrivate: 'h0123456789abcdef' } })
  write(join(root, 'salt'), '11'.repeat(32))
  assert.match(run(active, 1), /主人.*不匹配/)
  assert.match(run('', 1), /主人.*不匹配/) // 卸掉桥后，账本仍按原来的主人认受众
  const qqPrivate = pseudoId(Buffer.from('11'.repeat(32), 'hex'), 'qq:private', '10000034')
  write(join(root, 'meta.json'), { schema: 1, epoch: 1, tzOffsetMin: 0, owner: { qqPrivate } })
  assert.match(run(active), /共用.*身份/)
  env.DSH_FISH_HOME = join(dir, 'new-root')
  assert.match(run(active + '      config: { fishHome: "~/previous/home" }\n', 1), /fishHome/)
  write(join(root, 'salt'), 'bad')
  assert.match(run(active, 1), /salt/)
  assert.match(run(active + '      config: { identityFile: "SECRET_FIXTURE" }\n', 1), /identityFile/)
  assert.match(run(active + '- id: fish-ledger\n  config: { identityFile: !!js "SECRET_FIXTURE" }\n', 1), /identityFile/)
})

test('换包时按实际声明显示版本，不让留在依赖里的旧包造成冲突', t => {
  const { profile, write, run } = fixture(t, [fish, 'dsh-fish'])
  const legacy = join(profile, 'node_modules', 'dsh-fish', 'package.json')
  write(legacy, { ...JSON.parse(readFileSync(legacy)), version: '0.9.0', engines: { dsh: '<0.3.0-0' } })
  const pkg = join(profile, 'package.json')
  const config = JSON.parse(readFileSync(pkg))
  config.dsh.profile.bundles = [fish]
  write(pkg, config)
  assert.match(run(), /dsh-fish\s+声明启用\s+1\.0\.0/)
  config.dsh.profile.bundles = []
  write(pkg, config)
  const old = run(insert('dsh-fish'), 1)
  assert.match(old, /dsh-fish\s+声明启用\s+0\.9\.0/)
  assert.match(old, /engines.dsh/)
  assert.match(run(insert('dsh-fish') + '      disabled: true\n'), /已停用\s+0\.9\.0/)
  assert.doesNotMatch(run(insert('file:///offline/fish.mjs', 'dsh-fish')), /声明启用\s+\d/)
})

test('跳过不支持的宿主、裸包名与新包同装、YAML 错误不回显内容', t => {
  assert.match(fixture(t, [ledger], '0.3.1-alpha.1').run('', 1), /engines.dsh/)
  assert.match(fixture(t, [fish, 'dsh-fish']).run('', 1), /dsh-fish.*重复/)
  const legacy = fixture(t, ['dsh-fish'], '0.3.1-alpha.1')
  const approvals = join(legacy.profile, 'compatibility.json')
  legacy.write(approvals, { 'dsh-fish@1.0.0': ['0.3.1-alpha.1'] })
  const allowed = legacy.run()
  assert.match(allowed, /已有.*豁免/)
  assert.match(allowed, /旧包名.*本地改动/)
  legacy.write(approvals, { 'dsh-fish@1.0.0': ['0.3.1-alpha.1', '0.3.x'], 'dsh-fish@1.0.1': ['0.3.1-alpha.1'] })
  assert.match(legacy.run('', 1), /engines.dsh/)
  const { run } = fixture(t, [tc])
  assert.match(run('- config: [SECRET_FIXTURE\n', 2), /cordis.patch.yml/)
})

test('全新建账后桥可核对身份，再次运行不会替换旧盐或元数据', t => {
  const { dir, write, env, run } = fixture(t, [bridge, ledger])
  const root = join(dir, 'new-ledger')
  const identity = join(dir, 'identity.json')
  const init = () => spawnSync(process.execPath, [join(dirname(cli), 'init-ledger.mjs'), identity], { env, encoding: 'utf8' })
  write(identity, { schema: 2, ledgerRoot: root, bridge: {} })
  assert.equal(init().status, 1)
  write(identity, { schema: 2, owner: { ids: { qq: ['10000034'] } }, ledgerRoot: root, bridge: {} })
  const first = init()
  assert.equal(first.status, 0, first.stderr)
  assert.doesNotMatch(first.stdout, /10000034|[a-f0-9]{64}/)
  env.FISH_IDENTITY_FILE = identity
  const report = run(insert(bridge))
  assert.match(report, /共用同一份/)
  assert.doesNotMatch(report, /尚未就绪/)
  const read = () => ['salt', 'meta.json'].map(file => readFileSync(join(root, file), 'utf8'))
  const before = read()
  const again = init()
  assert.equal(again.status, 1)
  assert.match(again.stderr, /已存在/)
  assert.deepEqual(read(), before)
})

test('主人只有 Telegram、没有 QQ：仓库里的建账命令也建得成', t => {
  const { dir, write, env } = fixture(t, [bridge, ledger])
  const root = join(dir, 'new-ledger')
  const identity = join(dir, 'identity.json')
  write(identity, { schema: 2, owner: { ids: { telegram: ['10000034'] } }, ledgerRoot: root, bridge: {} })
  const made = spawnSync(process.execPath, [join(dirname(cli), 'init-ledger.mjs'), identity], { env, encoding: 'utf8' })
  assert.equal(made.status, 0, made.stderr)
  assert.doesNotMatch(made.stdout, /10000034/)
  assert.equal(JSON.parse(readFileSync(join(root, 'meta.json'), 'utf8')).owner.qqPrivate, null)
})

/** 把装的某个包换成这个版本；bundle 为真时自带加载用的补丁、也在 bundles 里（桥 0.3.0 起是这样） */
function release (f, name, version, bundle = true) {
  const base = join(f.profile, 'node_modules', name)
  f.write(join(base, 'package.json'), { name, version, engines: { dsh: '>=0.2.2-rc.5 <0.5.0' }, dsh: bundle ? { bundle: { patch: './cordis.patch.yml' } } : {} })
  f.write(join(base, 'cordis.patch.yml'), insert(name))
  const file = join(f.profile, 'package.json')
  const pkg = JSON.parse(readFileSync(file))
  const bundles = pkg.dsh.profile.bundles.filter(n => n !== name)
  pkg.dsh.profile.bundles = bundle ? [...bundles, name] : bundles
  f.write(file, pkg)
}

test('桥 0.3.0 装上就加载，旧的手写 insert 留着不算重复，编号不同才算', t => {
  const f = fixture(t, [fish, bridge])
  assert.match(f.run(), /fish-bridge.*手动 insert.*0\.3\.0/)
  release(f, bridge, '0.3.0')
  assert.match(f.run(), /fish-bridge\s+声明启用\s+0\.3\.0/)
  assert.match(f.run('- id: fish-bridge\n  disabled: true\n'), /fish-bridge\s+已停用/)
  // 同一个编号：宿主只挂后写的那条，配置也用那条的
  const kept = f.run(insert(bridge) + '      config: { identityFile: "/nowhere/SECRET_FIXTURE.json" }\n', 1)
  assert.doesNotMatch(kept, /重复/)
  assert.match(kept, /fish-bridge 的 identityFile/)
  assert.match(f.run(insert(bridge, 'my-bridge'), 1), /fish-bridge.*重复/)
  // 装着、却没列进 bundles
  release(f, bridge, '0.3.0', false)
  f.write(join(f.profile, 'node_modules', bridge, 'package.json'), { name: bridge, version: '0.3.0', dsh: { bundle: { patch: './cordis.patch.yml' } } })
  const idle = f.run()
  assert.match(idle, /fish-bridge.*仅安装/)
  assert.match(idle, /fish-bridge.*dsh\.profile\.bundles/)
  assert.doesNotMatch(idle, /手动 insert/)
})

test('数据目录搬过家：新桥跟着指针走，旧桥要写 fishHome', t => {
  const f = fixture(t, [fish, bridge])
  const root = join(f.dir, 'moved')
  f.write(join(f.dir, '.dsh-fish-location.json'), { root })
  release(f, bridge, '0.3.0')
  assert.doesNotMatch(f.run(), /fishHome/)
  assert.match(f.run('- id: fish-bridge\n  config: { fishHome: "~/.dsh-fish/home" }\n', 1), /fishHome/)
  release(f, bridge, '0.2.12', false)
  assert.match(f.run(insert(bridge), 1), /fishHome/)
  f.run(insert(bridge) + '      config: { fishHome: ' + JSON.stringify(join(root, 'home')) + ' }\n')
})

test('主人没有 QQ、或者写了几个：账本照身份核，对不上才提', t => {
  const f = fixture(t, [bridge, ledger])
  release(f, bridge, '0.3.0')
  const identity = join(f.dir, 'identity.json')
  const root = join(f.dir, 'evidence')
  f.env.FISH_IDENTITY_FILE = identity
  const who = ids => f.write(identity, { schema: 2, owner: { displayName: 'Christopher', ids }, ledgerRoot: root })
  const book = qqPrivate => f.write(join(root, 'meta.json'), { schema: 1, epoch: 1, tzOffsetMin: 0, owner: { qqPrivate } })
  f.write(join(root, 'salt'), '11'.repeat(32))
  const mine = pseudoId(Buffer.from('11'.repeat(32), 'hex'), 'qq:private', '10000034')
  who({ telegram: ['20000001'] })
  book(null)
  const none = f.run()
  assert.match(none, /没写 QQ 号/)
  assert.doesNotMatch(none, /不匹配|对不上|称呼|bridge\.profile/)
  book(mine)
  assert.match(f.run('', 1), /主人.*不匹配/)
  who({ qq: ['10000034'] })
  book(null)
  assert.match(f.run('', 1), /还没有 QQ 号时建的.*对不上/)
  who({ qq: ['10000034', '20000001'] })
  book(mine)
  assert.match(f.run(), /只认第一个/)
  who({ qq: ['20000001', '10000034'] })
  assert.match(f.run('', 1), /主人.*不匹配/)
  f.write(identity, { schema: 2, owner: { displayName: '小 明', ids: { qq: ['10000034'] } }, ledgerRoot: root })
  assert.match(f.run(), /称呼.*缺省的叫法/)
})

test('profile 的名字：新桥听宿主的，旧桥照身份配置找', t => {
  const f = fixture(t, [fish, bridge])
  const identity = join(f.dir, 'identity.json')
  f.env.FISH_IDENTITY_FILE = identity
  f.write(identity, { schema: 2, owner: { ids: { qq: ['10000034'] } } })
  release(f, bridge, '0.3.0')
  assert.doesNotMatch(f.run(), /bridge\.profile/)
  release(f, bridge, '0.2.12', false)
  assert.doesNotMatch(f.run(insert(bridge)), /bridge\.profile/) // 没写的，旧桥自己看命令行
  f.write(identity, { schema: 2, owner: { ids: { qq: ['10000034'] } }, bridge: { profile: 'web' } })
  assert.match(f.run(insert(bridge)), /bridge\.profile.*另一处/)
  release(f, bridge, '0.3.0')
  assert.match(f.run(), /bridge\.profile.*可以删掉/)
})

test('工具白名单：两边都会报名字就不用填，有一边是旧的才提', t => {
  const f = fixture(t, [fish, bridge, tc])
  f.write(join(f.dir, '.dsh-fish', 'config.json'), { tools: { restrict: true, fromPlugins: true, allow: [] } })
  release(f, bridge, '0.3.0')
  release(f, fish, '1.4.6')
  assert.match(f.run(), /白名单核对 compress、search_context、decompress、im_send/)
  release(f, fish, '1.4.7')
  const mixed = f.run()
  assert.match(mixed, /白名单核对 compress/)
  assert.doesNotMatch(mixed, /im_send/)
  release(f, bridge, '0.2.12', false)
  assert.match(f.run(insert(bridge)), /im_send/)
  release(f, bridge, '0.3.0')
  for (const fromPlugins of [false, undefined]) { // 没写过的缺省也是关的
    f.write(join(f.dir, '.dsh-fish', 'config.json'), { tools: { restrict: true, fromPlugins, allow: [] } })
    assert.match(f.run(), /im_send/)
  }
})
