import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync, backup } from 'node:sqlite'
import { test } from 'node:test'
import { backupAll, listSnapshots, loadConfig, restoreSnapshot, sendSnapshot, toDelete, verifySnapshot } from '../keeper/keeper.mjs'

const skip = backup ? false : '要 Node 22.16 以上'

function setup(t, extra = {}) {
  const root = mkdtempSync(join(tmpdir(), 'keeper-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const src = join(root, '数据')
  mkdirSync(join(src, 'sub'), { recursive: true })
  mkdirSync(join(src, 'cache'))
  writeFileSync(join(src, 'sub', '便条.json'), '{"a":1}')
  writeFileSync(join(src, 'token.txt'), 'fake')
  writeFileSync(join(src, 'cache', 'x'), 'x')
  const file = join(root, 'keeper.json')
  writeFileSync(file, JSON.stringify({ schema: 1, dest: join(root, 'out'), sources: [{ name: 'data', path: src, exclude: ['cache'], secrets: ['token*'] }], ...extra }))
  return { root, src, file, config: loadConfig(file) }
}

test('正在写的数据库也取得完整，还原出来能读到最后一条', { skip }, async t => {
  const { root, src, config } = setup(t)
  const db = new DatabaseSync(join(src, 'a.db'))
  db.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE m(v); INSERT INTO m VALUES (1),(2)')
  assert.ok(existsSync(join(src, 'a.db-wal')))
  // 边开着边备份，备份完就关：Windows 上没关的库删不掉
  const r = await backupAll(config).finally(() => db.close())
  assert.deepEqual(await verifySnapshot(r.path), [])
  assert.deepEqual(readdirSync(join(r.path, 'data')).sort(), ['a.db', 'sub', 'token.txt'])
  const to = join(root, 'back')
  assert.equal(await restoreSnapshot(r.path, to), 3)
  assert.deepEqual(readdirSync(join(to, 'data')).sort(), ['a.db', 'sub', 'token.txt'])
  assert.equal(readFileSync(join(to, 'data', 'sub', '便条.json'), 'utf8'), '{"a":1}')
  const copy = new DatabaseSync(join(to, 'data', 'a.db'), { readOnly: true })
  assert.equal(copy.prepare('SELECT count(*) n FROM m').get().n, 2)
  copy.close()
})

test('快照被改、缺文件，核对能发现', { skip }, async t => {
  const { config } = setup(t)
  const r = await backupAll(config)
  writeFileSync(join(r.path, 'data', 'token.txt'), 'f@ke')
  rmSync(join(r.path, 'data', 'sub', '便条.json'))
  assert.deepEqual(await verifySnapshot(r.path), ['缺文件：data/sub/便条.json', '内容变了：data/token.txt'])
})

test('坏的数据库、缺来源都算失败，不留半份快照', { skip }, async t => {
  const { src, config } = setup(t)
  writeFileSync(join(src, 'bad.db'), Buffer.concat([Buffer.from('SQLite format 3\0'), Buffer.alloc(5000, 7)]))
  await assert.rejects(backupAll(config), /bad\.db/)
  assert.deepEqual(readdirSync(config.dest), [])
  config.sources[0].path = join(src, '没有')
  await assert.rejects(backupAll(config), /来源不存在/)
})

test('不还原到原位置，也不覆盖有东西的目录', { skip }, async t => {
  const { root, src, config } = setup(t)
  const r = await backupAll(config)
  await assert.rejects(restoreSnapshot(r.path, src), /原来的位置/)
  mkdirSync(join(root, 'used'))
  writeFileSync(join(root, 'used', 'x'), '')
  await assert.rejects(restoreSnapshot(r.path, join(root, 'used')), /不是空的/)
})

test('备份目录不能放在来源里面', t => {
  const { src, file } = setup(t)
  writeFileSync(file, JSON.stringify({ schema: 1, dest: join(src, 'out'), sources: [{ name: 'data', path: src }] }))
  assert.throws(() => loadConfig(file), /互相包含/)
})

test('清理旧快照：7 天、4 周、6 个月，最新的总留着', () => {
  const names = []
  for (let i = 0; i < 400; i++) {
    const d = new Date(2030, 0, 1 + i)
    names.push(`${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-040000`)
  }
  const gone = new Set(toDelete(names, { daily: 7, weekly: 4, monthly: 6 }))
  const left = names.filter(n => !gone.has(n))
  assert.ok(names.slice(-7).every(n => left.includes(n)))
  assert.ok(left.length >= 13 && left.length <= 17, String(left.length))
  assert.deepEqual(toDelete(names.slice(0, 1), { daily: 0, weekly: 0, monthly: 0 }), [])
})

test('送出去的一份不带密钥，对方核对过才算数，旧的只留几份', { skip: skip || (process.platform === 'win32' && '假的 ssh 是 shell 脚本') }, async t => {
  const { root, config } = setup(t)
  const r = await backupAll(config)
  const ssh = join(root, 'ssh')
  writeFileSync(ssh, '#!/bin/sh\nwhile [ "$1" = -o ]; do shift 2; done\nexec sh -c "$2"\n')
  chmodSync(ssh, 0o755)
  const dir = join(root, "far o'dir")
  mkdirSync(dir)
  for (const n of ['20200101-000000.tar', '20200102-000000.tar', '别删我.tar']) writeFileSync(join(dir, n), '')
  const s = await sendSnapshot(r.path, { host: 'x', dir, keep: 2, sshOptions: ['IdentityAgent=none'] }, { ssh: [ssh] })
  assert.equal(s.withoutSecrets, 1)
  assert.deepEqual(readdirSync(dir).sort(), ['20200102-000000.tar', `${r.name}.tar`, '别删我.tar'].sort())
  const { execFileSync } = await import('node:child_process')
  execFileSync('tar', ['-xf', join(dir, `${r.name}.tar`), '-C', root])
  assert.deepEqual(await verifySnapshot(join(root, r.name)), [])
  assert.ok(!existsSync(join(root, r.name, 'data', 'token.txt')))
  assert.deepEqual(await listSnapshots(config.dest), [r.name])
  assert.deepEqual(readdirSync(config.dest), [r.name])
  writeFileSync(ssh, '#!/bin/sh\ncat >/dev/null; echo 0000\n')
  await assert.rejects(sendSnapshot(r.path, { host: 'x', dir, keep: 2 }, { ssh: [ssh] }), /不一致/)
})
