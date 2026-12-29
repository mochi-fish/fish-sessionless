// 跑分自己的测试：小号的整套跑一遍，样子要对、质量都要过底线；再核「比」的规矩。快慢的数一概不看，机器忙闲不该让 CI 变红。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { belowFloor, compare, validate, verdict } from '../lib.mjs'

const RUN = fileURLToPath(new URL('../run.mjs', import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 'fish-speed-test-'))
after(() => rmSync(dir, { recursive: true, force: true }))
const run = (...args) => spawnSync(process.execPath, [RUN, ...args], { encoding: 'utf8' })

test('--smoke：每一条都跑得起来，样子对，质量过底线', () => {
  const out = join(dir, 'smoke.json')
  const r = run('--smoke', '--json', out)
  assert.equal(r.status, 0, r.stdout + r.stderr)
  const report = JSON.parse(readFileSync(out, 'utf8'))
  assert.deepEqual(validate(report), [])
  assert.deepEqual(report.results.filter(belowFloor), [])
  // 说明里写的每一条都得真的跑到，跑到的每一条说明里都得有；recall 要一份 dsh-fish，这里没有
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
  const told = [...readme.matchAll(/^\| (`.+?`) \|/gm)].flatMap(([, cell]) => cell.match(/[a-z]+\.[a-z-]+/g) ?? [])
  assert.deepEqual([...new Set(report.results.map((x) => x.id))].sort(), told.filter((id) => !id.startsWith('recall.')).sort())
})

const env = { runtime: 'node v22', cpu: '甲', cores: 4, os: 'linux' }
const report = (...results) => ({ schema: 'mochi-bench/1', repo: 'r', commit: 'c'.repeat(40), dirty: false, date: '2026-11-19T00:00:00.000Z', env, mode: 'default', results })
const speed = (p50, more = {}) => ({ id: 'a.speed', title: '快慢', kind: 'speed', unit: 'ms', better: 'lower', n: 9, p50, p95: p50, min: p50, params: {}, ...more })
const quality = (value, more = {}) => ({ id: 'a.quality', title: '对不对', kind: 'quality', unit: '%', better: 'higher', value, n: 9, floor: 50, params: {}, ...more })
const state = (before, now) => compare(report(before), report(now)).rows[0].state

test('比：快慢要相对、绝对都超了才算慢，质量低一点就算', () => {
  assert.equal(state(speed(100), speed(125)), 'same')
  assert.equal(state(speed(100), speed(140)), 'worse')
  assert.equal(state(speed(0.2), speed(0.9)), 'same', '慢了四倍半，可还不到一毫秒')
  assert.equal(state(speed(100), speed(140, { min: 101 })), 'same', '最快那次没动，是机器忙')
  assert.equal(state(speed(100), speed(60)), 'better')
  assert.equal(state(speed(0.9), speed(0.2)), 'same', '快了也一样，不到一毫秒不算')
  assert.equal(state(speed(100, { better: 'higher' }), speed(60, { better: 'higher' })), 'worse')
  assert.equal(state(quality(90), quality(89)), 'worse')
  assert.equal(state(quality(0, { better: 'lower' }), quality(1, { better: 'lower' })), 'worse')
  assert.equal(state(speed(1, { params: { a: 1, b: 2 } }), speed(1, { params: { b: 2, a: 1 } })), 'same', '条件写的先后不算数')
  assert.equal(state(speed(1, { params: { a: 1 } }), speed(1, { params: { a: 2 } })), 'new')
  assert.deepEqual(compare({ ...report(speed(1)), env: { ...env, cpu: '乙' } }, report(speed(1))).envDiff, ['cpu'])
})

test('底线：漏了几条这种，底线是最多许几条', () => {
  assert.equal(belowFloor(quality(49)), true)
  assert.equal(belowFloor(quality(50)), false)
  assert.equal(belowFloor(quality(1, { better: 'lower', floor: 0 })), true)
})

test('样子不对的认得出来', () => {
  assert.deepEqual(validate(report(speed(1), quality(90))), [])
  for (const bad of [{ ...report(speed(1)), schema: 'x' }, report(), report(speed(1), speed(2)), report(speed(NaN)), report(quality(90, { floor: undefined }))]) {
    assert.notDeepEqual(validate(bad), [])
  }
})

test('算不算过：质量变差就不过；快慢只有要严、又是同一台机器才算', () => {
  const wrong = (before, now, strict, change = {}) => verdict(report(now), compare({ ...report(before), ...change }, report(now)), strict).wrong
  assert.deepEqual(wrong(quality(90), quality(80)), ['a.quality 比以前差'])
  assert.deepEqual(verdict(report(quality(40))).wrong, ['a.quality 没过底线'])
  assert.deepEqual(wrong(speed(10), speed(20)), [])
  assert.deepEqual(wrong(speed(10), speed(20), true), ['a.speed 比以前慢'])
  assert.deepEqual(wrong(speed(10), speed(20), true, { env: { ...env, cpu: '乙' } }), [])
})

// plinth 这一区的数每次都一样，拿它走一遍命令行
test('退出码：不过是 1，用错了是 2', () => {
  const file = join(dir, 'plinth.json')
  assert.equal(run('--smoke', '--only', 'plinth', '--json', file).status, 0)
  const base = JSON.parse(readFileSync(file, 'utf8'))
  base.results.find((x) => x.id === 'plinth.recall').value += 5
  base.env.cpu = '别的'
  writeFileSync(file, JSON.stringify(base))
  const r = run('--smoke', '--only', 'plinth', '--compare', file)
  assert.equal(r.status, 1)
  assert.match(r.stdout, /不是同一个环境（cpu 不一样）[^]*不行：plinth\.recall 比以前差/)
  assert.equal(run('--only', 'nope').status, 2)
  assert.equal(run('--smoke', '--write-baseline').status, 2)
  assert.equal(run('--smoke', '--only', 'plinth', '--json', join(dir, 'nope', 'x.json')).status, 2, '存不了要先说，别跑完了才发现')
})
