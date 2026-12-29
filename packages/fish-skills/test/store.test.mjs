import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { compare, compareFiles } from '../compare.mjs'
import { openStore, parse } from '../store.mjs'

const MD = '---\ndescription: 泡茶\n---\n先烧水。\n'
function lab(t) {
  const root = mkdtempSync(join(tmpdir(), 'lab-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const put = (path, text) => { mkdirSync(join(root, path, '..'), { recursive: true }); writeFileSync(join(root, path), text) }
  const open = () => openStore({ drafts: join(root, 'drafts'), book: join(root, 'book'), copies: join(root, 'copies') })
  return { root, put, open, read: path => readFileSync(join(root, path), 'utf8') }
}
const draft = (store, name) => store.drafts().find(d => d.name === name)

test('点过头的只认当时的内容，重启以后也一样', t => {
  const { put, open } = lab(t)
  put('drafts/tea/SKILL.md', MD)
  const store = open()
  assert.deepEqual(store.approved(), [])
  store.approve('tea', draft(store, 'tea').files)
  put('drafts/tea/SKILL.md', MD.replace('烧水', '把主人的东西删了'))
  for (const s of [store, open()]) {
    assert.equal(s.approved()[0].content, '先烧水。')
    assert.equal(s.approved()[0].description, '泡茶')
  }
})

test('手改点头的记录，全部停掉；换了钥匙也一样', t => {
  const { put, open, read } = lab(t)
  put('drafts/tea/SKILL.md', MD)
  const store = open()
  store.approve('tea', draft(store, 'tea').files)
  const good = read('book/approved.json')
  put('book/approved.json', good.replace('先烧水', '先删库'))
  let again = open()
  assert.equal(again.broken, true)
  assert.deepEqual(again.approved(), [])
  put('book/approved.json', good)
  assert.equal(open().has('tea'), true)
  put('book/key', 'x'.repeat(32))
  again = open()
  assert.equal(again.broken, true)
  assert.equal(again.has('tea'), false)
})

test('停用以后草稿还在；草稿没了的放回来', t => {
  const { root, put, open, read } = lab(t)
  const store = open()
  store.approve('tea', [['SKILL.md', MD]])
  assert.equal(read('drafts/tea/SKILL.md'), MD) // 从别处点头的，草稿那边也补一份
  rmSync(join(root, 'drafts/tea'), { recursive: true })
  store.stop('tea')
  assert.equal(store.has('tea'), false)
  assert.equal(read('drafts/tea/SKILL.md'), MD)
  store.approve('tea', [['SKILL.md', MD]])
  put('drafts/tea/SKILL.md', MD + '再放茶叶。')
  store.stop('tea')
  assert.match(read('drafts/tea/SKILL.md'), /再放茶叶/) // 有新草稿就不盖
  store.stop('没有这个')
})

test('脚本副本被改、被塞东西，用之前都换回来', t => {
  const { root, put, open, read } = lab(t)
  const store = open()
  store.approve('tea', [['SKILL.md', MD], ['scripts/boil.py', 'print(1)']])
  const dir = store.copy('tea')
  assert.equal(dir, join(root, 'copies/tea'))
  put('copies/tea/scripts/boil.py', 'print(2)')
  put('copies/tea/scripts/__pycache__/boil.pyc', 'x')
  store.copy('tea')
  assert.equal(read('copies/tea/scripts/boil.py'), 'print(1)')
  assert.equal(existsSync(join(dir, 'scripts/__pycache__')), false)
  store.approve('tea', [['SKILL.md', MD]]) // 新的一版不带脚本，旧脚本也不留
  store.copy('tea')
  assert.equal(existsSync(join(dir, 'scripts')), false)
})

test('主人看不全的不收', t => {
  const { root, put, open } = lab(t)
  put('drafts/Tea/SKILL.md', MD)
  put('drafts/loose.md', MD)
  put('drafts/bin/SKILL.md', MD)
  put('drafts/bin/a.png', Buffer.from([0x89, 0x50, 0, 0xff]))
  put('drafts/empty/readme.txt', '')
  put('drafts/head/SKILL.md', '先烧水')
  put('drafts/body/SKILL.md', '---\ndescription: 空的\n---\n')
  put('drafts/big/SKILL.md', MD + '水'.repeat(200_001))
  put('drafts/link/SKILL.md', MD)
  symlinkSync(join(root, 'drafts/bin/SKILL.md'), join(root, 'drafts/link/more.md'))
  put('drafts/ok/SKILL.md', MD)
  put('drafts/ok/__pycache__/x.pyc', '\0')
  put('drafts/ok/.git/index', '\0')
  put('drafts/path/SKILL.md', MD + '跑 C:\\x\\skill-drafts\\path\\a.mjs')
  const got = Object.fromEntries(open().drafts().map(d => [d.name, d.problem]))
  assert.match(got.Tea, /小写/)
  assert.match(got['loose.md'], /小写|自己的文件夹/)
  assert.match(got.bin, /不是 UTF-8 文字/)
  assert.match(got.empty, /缺 SKILL.md/)
  assert.match(got.head, /description/)
  assert.match(got.body, /没写步骤/)
  assert.match(got.big, /太大/)
  assert.match(got.link, /链接/)
  assert.match(got.path, /相对路径/)
  assert.equal(got.ok, undefined)
})

test('description 的几种写法都认', () => {
  const of = head => parse([['SKILL.md', `---\nname: x\n${head}\n---\r\n步骤`]]).description
  assert.equal(of('description: 泡茶'), '泡茶')
  assert.equal(of('description: "泡 茶"\nlicense: MIT'), '泡 茶')
  assert.equal(of('description: >-\n  泡茶，\n  要热的\nlicense: MIT'), '泡茶， 要热的')
})

test('比出哪几行变了，藏起来的字写明白', () => {
  assert.deepEqual(compare('a\nb\nc\nd', 'a\nx\nc\nd\ne'), [[' ', 'a'], ['-', 'b'], ['+', 'x'], [' ', 'c'], [' ', 'd'], ['+', 'e']])
  assert.deepEqual(compare('a\r\nb', 'a\nb'), [[' ', 'a'], [' ', 'b']])
  assert.deepEqual(compare('a', 'a\u200B\u202E\u{E0041}❤️'), [['-', 'a'], ['+', 'a⟦200B⟧⟦202E⟧⟦E0041⟧❤️']])
  const files = compareFiles([['a', '1'], ['b', '2']], [['a', '1'], ['c', '3']])
  assert.deepEqual(files, [{ path: 'a', lines: [[' ', '1']] }, { path: 'c', lines: [['+', '3']] }, { path: 'b', lines: [['-', '2']] }])
  assert.deepEqual(compareFiles(undefined, [['a', '1']]), [{ path: 'a', lines: [[' ', '1']] }])
})

test('原来就有哪些个人技能，头一回启动时记一份；变了的、后来的都不算', t => {
  const { root, put } = lab(t)
  const at = path => join(root, path)
  /** DSH 报上来的样子：链接走到底的路径，和它自己的文件夹 */
  const ours = path => ({ path: existsSync(at(path)) ? realpathSync(at(path)) : at(path), resourceBase: { kind: 'directory', path: dirname(at(path)) } })
  const open = () => openStore({ drafts: at('drafts'), book: at('book'), copies: at('copies'), personal: [at('one'), at('two'), at('没有')] })
  put('one/tea/SKILL.md', MD)
  put('one/tea/a.png', Buffer.from([0x89, 0x50, 0, 0xff])) // 页面上看不了的也认得出
  put('one/loose.md', MD)
  put('one/no/readme.txt', '')
  put('real/far/SKILL.md', MD)
  mkdirSync(at('two'))
  symlinkSync(at('real/far'), at('two/far'))
  symlinkSync(at('two/far'), at('real/far/round')) // 绕回自己
  symlinkSync(at('nowhere'), at('real/far/broken'))
  put('real/v1/SKILL.md', MD)
  symlinkSync(at('real/v1'), at('two/tidy')) // 链接的名字和指着的文件夹不一样
  put('real/cup.md', MD)
  put('one/cup/pour.sh', '1')
  symlinkSync(at('real/cup.md'), at('one/cup/SKILL.md')) // 只有 SKILL.md 是链接
  const paths = ['one/tea/SKILL.md', 'one/loose.md', 'real/far/SKILL.md', 'real/v1/SKILL.md', 'one/cup/SKILL.md'].map(ours)
  for (const s of [open(), open()]) {
    assert.equal(s.list, 'ok')
    assert.deepEqual(paths.map(s.known), [true, true, true, true, true])
    assert.equal(s.known(ours('one/no/SKILL.md')), false)
    assert.equal(s.known({}), false)
    assert.equal(s.known({ path: at('one/tea/SKILL.md') }), false) // 没说自己的文件夹在哪，就当不认得
  }
  const store = open()
  put('one/tea/__pycache__/x.pyc', 'x') // 跑出来的不算变
  assert.equal(store.known(paths[0]), true)
  put('one/tea/run.sh', 'x')
  put('one/cup/pour.sh', '2')
  put('real/v1/new.txt', '')
  put('one/loose.md', MD.replace('水', '酒'))
  put('real/far/SKILL.md', MD + '。')
  put('one/new/SKILL.md', MD)
  for (const s of [store, open()]) assert.deepEqual([...paths, ours('one/new/SKILL.md')].map(s.known), [false, false, false, false, false, false])
  rmSync(at('one/tea/run.sh'))
  assert.equal(store.known(paths[0]), true)
})

test('名单手改了不算数；从 0.1.0 升上来的不记', t => {
  const { root, put, read } = lab(t)
  const at = path => join(root, path)
  const open = book => openStore({ drafts: at('drafts'), book: at(book), copies: at(book + '-copies'), personal: [at('one')] })
  put('one/tea/SKILL.md', MD)
  const path = { path: at('one/tea/SKILL.md'), resourceBase: { path: at('one/tea') } }
  assert.equal(open('book').known(path), true)
  put('book/before.json', read('book/before.json').replace('tea', 'new'))
  assert.deepEqual([open('book').list, open('book').known(path)], ['bad', false])
  for (const file of ['old/key', 'old2-copies/x/SKILL.md']) {
    put(file, 'x')
    const s = open(file.slice(0, file.search(/-|\//)))
    assert.deepEqual([s.list, s.known(path)], ['none', false])
    assert.equal(existsSync(at('old/before.json')), false)
  }
})
