// golden-request 的测试：不带参数跑（node --test tools/test/test-golden-request.mjs）。
// 桥用 fixtures/golden/ 里的三份小桥（只给桌面打字贴抬头）；都只跑拷贝，临时目录带记号、跑完删。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeScratch } from '../_lib/scratch.mjs'
import { loadConfigPkg } from '../_lib/deps.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const GR = join(HERE, '..', 'golden-request')
const FIX = join(HERE, 'fixtures', 'golden')
const A = join(FIX, 'bridge-a.mjs'), A2 = join(FIX, 'bridge-a2.mjs'), B = join(FIX, 'bridge-b.mjs')

const node = (script, args) => {
  const r = spawnSync(process.execPath, [join(GR, script), ...args], { encoding: 'utf8', timeout: 120_000 })
  return { code: r.status, out: r.stdout ?? '', err: r.stderr ?? '' }
}
const leftovers = () => readdirSync(realpathSync(tmpdir())).filter((n) => n.startsWith('fish-bridge-golden-')).sort()
const withScratch = async (fn) => {
  const s = makeScratch('fish-bridge-gr-test-')
  try { await fn(s.dir) } finally { assert.equal(s.cleanup(), true) }
}
const fixtureFiles = () => readdirSync(FIX).sort()
// @mochi-fish/config 解析得到时（仓库里有兄弟包，或者设了 FISH_DEPS_DIR），run-one 会核身份配置并把结果记进输出
const { mod: CFG } = await loadConfigPkg()
const ID_OK = CFG !== null ? { ok: true, why: null } : { ok: null, why: 'no-config-package' }

test('run-one：同一份桥跑两遍逐字节相同；钟拨死、身份配置读得到、临时目录换成 <TMP>、跑完删干净', async () => {
  await withScratch(async (dir) => {
    const before = leftovers()
    const fixBefore = fixtureFiles()
    const r1 = node('run-one.mjs', [A, join(dir, 'one.json')])
    assert.equal(r1.code, 0, r1.err)
    const r2 = node('run-one.mjs', [A, join(dir, 'two.json')])
    assert.equal(r2.code, 0, r2.err)
    const one = readFileSync(join(dir, 'one.json'))
    assert.ok(one.equals(readFileSync(join(dir, 'two.json'))), '两遍不一样')
    const j = JSON.parse(one.toString('utf8'))
    assert.equal(j.bridge, 'bridge-a.mjs')
    assert.match(j.sha256, /^[0-9a-f]{64}$/)
    assert.equal(Object.keys(j.scenarios).length, 16)
    const desk1 = j.scenarios['S1-base'].messages.find((m) => m.id === 'desk-1')
    assert.equal(desk1.blocks[0].text, '（桌面 · 兔 · 2030-01-01）\n我早弄完了')
    assert.deepEqual(j.identity, ID_OK, '缺省身份配置照 config 0.2.0 写，桥那边认')
    assert.equal(j.scenarios['S1-base'].passedThrough, false)
    assert.equal(j.scenarios['S6a-short-history'].passedThrough, false)
    assert.deepEqual(j.stray, [])
    assert.deepEqual(j.fetchBlocked, [])
    const text = one.toString('utf8')
    assert.ok(!text.includes(realpathSync(tmpdir())), '输出里不该有临时目录')
    assert.ok(!text.includes(tmpdir().split('\\').join('/')), '输出里不该有临时目录')
    assert.deepEqual(leftovers(), before, '临时目录没删干净')
    assert.deepEqual(fixtureFiles(), fixBefore, '桥往源文件旁边写了东西')
  })
})

test('run-one：--identity 换身份配置', async () => {
  await withScratch(async (dir) => {
    const id = join(dir, 'identity.json')
    writeFileSync(id, JSON.stringify({ schema: 2, owner: { displayName: '鹅', ids: { qq: ['10009'] } } }))
    const r = node('run-one.mjs', [A, join(dir, 'out.json'), '--identity', id])
    assert.equal(r.code, 0, r.err)
    const j = JSON.parse(readFileSync(join(dir, 'out.json'), 'utf8'))
    assert.match(j.scenarios['S1-base'].messages.find((m) => m.id === 'desk-1').blocks[0].text, /^（桌面 · 鹅 · 2030-01-01）/)
    assert.deepEqual(j.identity, ID_OK)
  })
})

test('run-one：--identity 给的是 config 0.2.0 不认的老写法（owner.name），照跑，输出里记 ok false 和 why', { skip: CFG === null ? '解析不到 @mochi-fish/config（设 FISH_DEPS_DIR）' : false }, async () => {
  await withScratch(async (dir) => {
    const id = join(dir, 'identity.json')
    writeFileSync(id, JSON.stringify({ schema: 2, owner: { name: '鹅', ids: { qq: ['10009'] } } }))
    const r = node('run-one.mjs', [A, join(dir, 'out.json'), '--identity', id])
    assert.equal(r.code, 0, r.err)
    const j = JSON.parse(readFileSync(join(dir, 'out.json'), 'utf8'))
    assert.equal(j.identity.ok, false)
    assert.equal(typeof j.identity.why, 'string')
    assert.match(j.scenarios['S1-base'].messages.find((m) => m.id === 'desk-1').blocks[0].text, /^（桌面 · 主人 · 2030-01-01）/)
  })
})

test('run-one：不收装着的桥、不覆盖、参数错都退 2', async () => {
  await withScratch(async (dir) => {
    const installed = join(dir, 'node_modules', 'some-bridge', 'bridge.mjs')
    mkdirSync(dirname(installed), { recursive: true })
    copyFileSync(A, installed)
    let r = node('run-one.mjs', [installed, join(dir, 'x.json')])
    assert.equal(r.code, 2)
    assert.match(r.err, /--allow-installed/)
    assert.ok(!existsSync(join(dir, 'x.json')))
    r = node('run-one.mjs', [installed, join(dir, 'x.json'), '--allow-installed'])
    assert.equal(r.code, 0, r.err)
    assert.deepEqual(readdirSync(dirname(installed)), ['bridge.mjs'], '装着的那份旁边不该多东西')
    r = node('run-one.mjs', [A, join(dir, 'x.json')])
    assert.equal(r.code, 2)
    assert.match(r.err, /不覆盖/)
    r = node('run-one.mjs', [A, join(dir, 'node_modules', 'out.json')])
    assert.equal(r.code, 2)
    r = node('run-one.mjs', [join(dir, 'nope.mjs'), join(dir, 'y.json')])
    assert.equal(r.code, 2)
    r = node('run-one.mjs', [A])
    assert.equal(r.code, 2)
    r = node('run-one.mjs', [A, join(dir, 'y.json'), '--bogus'])
    assert.equal(r.code, 2)
    r = node('run-one.mjs', [A, join(dir, 'y.json'), '--identity', join(dir, 'nope.json')])
    assert.equal(r.code, 2)
  })
})

test('compare：请求一样退 0，历史消息的字变了退 1 并列出是哪几条', async () => {
  await withScratch(async (dir) => {
    let r = node('compare.mjs', [join(dir, 'same'), `a=${A}`, `a2=${A2}`])
    assert.equal(r.code, 0, r.out + r.err)
    assert.match(r.out, /结论：历史消息逐字相同/)
    for (const f of ['a.json', 'a2.json', 'report.txt', 'summary.json']) assert.ok(existsSync(join(dir, 'same', f)), f)
    r = node('compare.mjs', [join(dir, 'diff'), `a=${A}`, `b=${B}`])
    assert.equal(r.code, 1)
    const s = JSON.parse(readFileSync(join(dir, 'diff', 'summary.json'), 'utf8'))
    assert.equal(s.ok, false)
    const ids = s.pairs['S1-base:a->b'].ids
    assert.ok(ids.includes('desk-1:changed') && ids.includes('desk-3:changed'), ids.join(','))
    assert.ok(ids.every((x) => /^desk-/.test(x)), '只有桌面打字该变')
    assert.match(readFileSync(join(dir, 'diff', 'report.txt'), 'utf8'), /desk \| user \| changed/)
    r = node('compare.mjs', [join(dir, 'diff'), `a=${A}`, `b=${B}`])
    assert.equal(r.code, 2, '输出目录不是空的')
    r = node('compare.mjs', [join(dir, 'x'), `a=${A}`, `a=${B}`])
    assert.equal(r.code, 2, '名字重复')
    r = node('compare.mjs', [join(dir, 'x'), `a=${A}`, `${B}`])
    assert.equal(r.code, 2, '没写名字')
    r = node('compare.mjs', [join(dir, 'x'), `a=${A}`])
    assert.equal(r.code, 2, '只有一份')
  })
})

test('golden：write / check / --update', async () => {
  await withScratch(async (dir) => {
    const g = join(dir, 'golden', 'request.json')
    let r = node('golden.mjs', ['check', A, '--golden', g])
    assert.equal(r.code, 2)
    assert.match(r.err, /先 write/)
    mkdirSync(dirname(g), { recursive: true })
    r = node('golden.mjs', ['write', A, '--golden', g])
    assert.equal(r.code, 0, r.err)
    r = node('golden.mjs', ['write', A, '--golden', g])
    assert.equal(r.code, 2, '不带 --update 不换')
    r = node('golden.mjs', ['check', A2, '--golden', g])
    assert.equal(r.code, 0, r.out + r.err)
    r = node('golden.mjs', ['check', B, '--golden', g])
    assert.equal(r.code, 1)
    assert.match(r.out, /-- S1-base：消息不同 \d+ 条/)
    assert.match(r.out, /desk-1/)
    r = node('golden.mjs', ['write', B, '--golden', g, '--update'])
    assert.equal(r.code, 0, r.err)
    r = node('golden.mjs', ['check', B, '--golden', g])
    assert.equal(r.code, 0)
    r = node('golden.mjs', ['check', B, '--golden', g, '--update'])
    assert.equal(r.code, 2)
    r = node('golden.mjs', ['nope', B, '--golden', g])
    assert.equal(r.code, 2)
    assert.deepEqual(readdirSync(dirname(g)), ['request.json'], '不该留 .tmp')
  })
})
