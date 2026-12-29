// init-ledger.test.mjs —— 建账本的命令 fish-ledger-init（0.3.0 起随包发）：建得成、建不成时说清为什么、绝不碰已有的目录。
// 每一遍都在子进程里跑，家目录指到临时目录，FISH_* / DSH_* 环境变量全清掉。号都是占位的。
import { test, describe, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { loadKey, ownerMatches, readMeta } from '../../ledger-core/ledger-core.mjs'

const PKG_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PKGS = path.resolve(PKG_DIR, '..')
const SCRIPT = path.join(PKG_DIR, 'init-ledger.mjs')
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fish-ledger-init-test-'))
after(() => { if (process.env.KEEP !== '1') fs.rmSync(TMP, { recursive: true, force: true }) })

let n = 0
/** 一个空的家目录，加一份身份文件（raw 原样写；identity 是对象） */
function world({ identity, raw } = {}) {
  const home = path.join(TMP, `w${++n}`)
  fs.mkdirSync(home)
  const file = path.join(home, '身份 1.json')
  if (raw !== undefined || identity !== undefined) fs.writeFileSync(file, raw ?? JSON.stringify(identity))
  return { home, file, book: path.join(home, '账本') }
}
function init(w, args = [w.file], { env: extra = {}, script = SCRIPT, cwd = w.home } = {}) {
  const env = {}
  for (const [k, v] of Object.entries(process.env)) if (!/^(FISH_|DSH_)/i.test(k)) env[k] = v
  const r = spawnSync(process.execPath, [script, ...args], { env: { ...env, HOME: w.home, USERPROFILE: w.home, ...extra }, cwd, encoding: 'utf8', timeout: 30_000 })
  return { status: r.status, out: r.stdout, err: r.stderr }
}
const QQ = { ids: { qq: ['10001'] } }

describe('fish-ledger-init', () => {
  test('主人有 QQ：建出一本账本核心认得的账，主人对得上，标准输出不带号和盐', () => {
    const w = world({ identity: { schema: 2, owner: QQ, ledgerRoot: '~/账本' } })
    const r = init(w)
    assert.equal(r.status, 0, r.err)
    const key = loadKey(w.book)
    const meta = readMeta(w.book)
    assert.equal(ownerMatches(key, meta, '10001'), true)
    assert.equal(ownerMatches(key, meta, null), false)
    assert.equal(meta.tzOffsetMin, 0 - new Date().getTimezoneOffset())
    assert.deepEqual(fs.readdirSync(w.book).sort(), ['meta.json', 'salt'])
    assert.ok(r.out.includes('已建立新账本：' + w.book))
    assert.ok(!r.out.includes('10001') && !r.out.includes(key.toString('hex')))
  })

  test('主人没有 QQ（只有 Telegram，或者写明没有主人）：照样建，meta 里明写 null，并提醒一句', () => {
    for (const owner of [{ ids: { telegram: ['10001'] } }, null]) {
      const w = world({ identity: { schema: 2, owner, ledgerRoot: '~/账本' } })
      const r = init(w)
      assert.equal(r.status, 0, r.err)
      const meta = readMeta(w.book)
      assert.equal(meta.owner.qqPrivate, null)
      assert.equal(ownerMatches(loadKey(w.book), meta, '0'), true)
      assert.equal(ownerMatches(loadKey(w.book), meta, '10001'), false)
      assert.ok(r.out.includes('没有主人的 QQ 号'))
    }
  })

  test('路径可以写相对的，照当前目录算', () => {
    const w = world({ identity: { schema: 2, owner: QQ, ledgerRoot: '~/账本' } })
    assert.equal(init(w, [path.basename(w.file)]).status, 0)
    assert.notEqual(readMeta(w.book), null)
  })

  test('建不成的每一种都分开说，而且什么都没建', () => {
    const good = { schema: 2, owner: QQ, ledgerRoot: '~/账本' }
    const cases = [
      ['没给参数', {}, { args: () => [] }, ['用法', 'fish-ledger-init', 'ledgerRoot']],
      ['给多了', { identity: good }, { args: (w) => [w.file, 'x'] }, ['用法']],
      ['文件不在', {}, {}, ['读不到身份文件']],
      ['不是 JSON', { raw: '{"schema":2,}' }, {}, ['不是合格的 JSON', '逗号']],
      ['不是 UTF-8', { raw: Buffer.from([0x7b, 0xff, 0xfe, 0x7d]) }, {}, ['UTF-8']],
      ['太大', { raw: ' '.repeat(70_000) }, {}, ['太大']],
      ['号写成数字', { identity: { ...good, owner: { ids: { qq: [10001] } } } }, {}, ['写得不对', 'owner.ids.qq[0]']],
      ['没写 owner', { identity: { schema: 2, ledgerRoot: '~/账本' } }, {}, ['owner', 'null']],
      ['没写 ledgerRoot', { identity: { schema: 2, owner: QQ } }, {}, ['没写 ledgerRoot', '"ledgerRoot": ']],
      ['两处根不一样', { identity: good }, { env: (w) => ({ FISH_LEDGER_DIR: path.join(w.home, '别处') }) }, ['FISH_LEDGER_DIR']],
      ['上级目录不在', { identity: { ...good, ledgerRoot: '~/没有/账本' } }, {}, ['上级目录不存在', '没有']],
    ]
    for (const [name, files, how, want] of cases) {
      const w = world(files)
      const before = fs.readdirSync(w.home)
      const r = init(w, how.args?.(w), { env: how.env?.(w) })
      assert.equal(r.status, 1, name)
      assert.equal(r.out, '', name)
      for (const s of want) assert.ok(r.err.includes(s), `${name}：要有「${s}」，实际是 ${r.err}`)
      assert.ok(!r.err.includes('10001') && !r.err.includes('node:internal'), name)
      assert.deepEqual(fs.readdirSync(w.home), before, name)
    }
  })

  test('目标已经在：空目录、旧账本、同名文件、指过去的链接都不碰', () => {
    const kinds = {
      空目录: (p) => fs.mkdirSync(p),
      旧账本: (p) => { fs.mkdirSync(p); fs.writeFileSync(path.join(p, 'salt'), '旧盐') },
      同名文件: (p) => fs.writeFileSync(p, '别的东西'),
      链接: (p) => { fs.mkdirSync(p + '-真'); fs.symlinkSync(p + '-真', p, 'junction') },
    }
    for (const [name, make] of Object.entries(kinds)) {
      const w = world({ identity: { schema: 2, owner: QQ, ledgerRoot: '~/账本' } })
      make(w.book)
      const look = () => (fs.statSync(w.book).isDirectory() ? fs.readdirSync(w.book).map((f) => [f, fs.readFileSync(path.join(w.book, f), 'utf8')]) : fs.readFileSync(w.book, 'utf8'))
      const before = look()
      const r = init(w)
      assert.equal(r.status, 1, name)
      assert.ok(r.err.includes('已存在，未覆盖'), name)
      assert.deepEqual(look(), before, name)
    }
  })

  test('npm 装出来的布局：依赖按包名找，两种摆法都行；依赖坏了照原样报，不去别处找', () => {
    const files = { 'fish-ledger': ['init-ledger.mjs', 'package.json'], 'ledger-core': ['ledger-core.mjs', 'package.json'], config: ['index.mjs', 'package.json'] }
    for (const nested of [true, false]) {
      const w = world({ identity: { schema: 2, owner: QQ, ledgerRoot: '~/账本' } })
      const scope = path.join(w.home, 'app', 'node_modules', '@mochi-fish')
      const at = (name) => (nested && name !== 'fish-ledger' ? path.join(scope, 'fish-ledger', 'node_modules', '@mochi-fish', name) : path.join(scope, name))
      for (const [name, list] of Object.entries(files)) {
        fs.mkdirSync(at(name), { recursive: true })
        for (const f of list) fs.copyFileSync(path.join(PKGS, name, f), path.join(at(name), f))
      }
      const script = path.join(at('fish-ledger'), 'init-ledger.mjs')
      const r = init(w, [w.file], { script })
      assert.equal(r.status, 0, r.err)
      assert.notEqual(readMeta(w.book), null)
      fs.writeFileSync(path.join(at('config'), 'index.mjs'), "throw new Error('坏了')")
      assert.ok(init(w, [w.file], { script }).err.includes('坏了'))
    }
  })

  test('包里登记了这个命令，脚本在发布清单里、有 shebang', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'package.json'), 'utf8'))
    assert.equal(pkg.bin['fish-ledger-init'], 'init-ledger.mjs')
    assert.ok(pkg.files.includes('init-ledger.mjs'))
    assert.ok(fs.readFileSync(SCRIPT, 'utf8').startsWith('#!/usr/bin/env node\n'))
  })
})
