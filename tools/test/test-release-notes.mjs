// tools/release-notes.mjs 的测试：取哪一节、上一版是谁、命令行认不认得出标签。
// 用法：node --test tools/test/test-release-notes.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseTag, previousTag, releaseBody, sectionOf } from '../release-notes.mjs'

const CLI = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'release-notes.mjs')
const run = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' })

const LOG = `# 改动记录

## 未发布

- 还没发的

## 0.2.10

- 第十版
### 小标题
- 还是第十版

## 0.2.1 (2026-12-10)

- 第一版

## 0.2.0

## 0.1.0
- 最早的`

test('只取那一版的一节，0.2.1 和 0.2.10 不混', () => {
  assert.equal(sectionOf(LOG, '0.2.10'), '- 第十版\n### 小标题\n- 还是第十版')
  assert.equal(sectionOf(LOG, '0.2.1'), '- 第一版')
  assert.equal(sectionOf(LOG, '0.1.0'), '- 最早的')
  assert.equal(sectionOf(LOG.replaceAll('\n', '\r\n'), '0.2.1'), '- 第一版')
})

test('没有这一版、标题下面是空的，都当没写', () => {
  assert.equal(sectionOf(LOG, '0.3.0'), null)
  assert.equal(sectionOf(LOG, '0.2.0'), null)
  assert.equal(sectionOf(LOG, '0.2'), null)
})

test('上一版按版本大小找，不看别的包，也不看比它新的', () => {
  const tags = ['fish-bridge-v0.2.9', 'fish-bridge-v0.2.10', 'fish-bridge-v0.2.2', 'fish-ledger-v0.2.11', 'v0.2.0', 'fish-bridge-v0.4.0']
  assert.equal(previousTag(tags, 'fish-bridge', '0.3.0'), 'fish-bridge-v0.2.10')
  assert.equal(previousTag(tags, 'fish-bridge', '0.2.10'), 'fish-bridge-v0.2.9')
  assert.equal(previousTag(tags, 'fish-bridge', '0.2.2'), null)
})

test('标签拆成包短名和版本', () => {
  assert.deepEqual(parseTag('fish-pack-zh-v0.4.3'), { short: 'fish-pack-zh', version: '0.4.3' })
  for (const bad of ['v0.2.0', 'fish-bridge-v0.2', 'fish-bridge-v0.2.0-rc.1', '', '../x-v1.0.0']) assert.equal(parseTag(bad), null)
})

test('插件给 dsh plugin 的装法，库给 npm install；第一版没有对比链接', () => {
  const plugin = releaseBody({ short: 'fish-bridge', version: '0.3.0', section: '- 甲', isPlugin: true, prev: 'fish-bridge-v0.2.12' })
  assert.match(plugin, /dsh plugin --profile <你的 profile> add @mochi-fish\/fish-bridge@0\.3\.0/)
  assert.match(plugin, /compare\/fish-bridge-v0\.2\.12\.\.\.fish-bridge-v0\.3\.0/)
  const lib = releaseBody({ short: 'privacy-scan', version: '0.3.0', section: '- 甲', isPlugin: false, prev: null })
  assert.match(lib, /npm install @mochi-fish\/privacy-scan@0\.3\.0/)
  assert.match(lib, /blob\/privacy-scan-v0\.3\.0\/tools\/privacy-scan\/CHANGELOG\.md/)
  assert.doesNotMatch(lib, /compare\//)
})

test('命令行：写了退 0，没写、认不出的标签退 1，说清缺什么', () => {
  const ok = run('--check', 'privacy-scan-v0.3.0')
  assert.equal(ok.status, 0, ok.stderr)
  const missing = run('fish-bridge-v9.9.9')
  assert.equal(missing.status, 1)
  assert.match(missing.stderr, /packages\/fish-bridge\/CHANGELOG\.md 里没有写 9\.9\.9/)
  assert.equal(missing.stdout, '')
  assert.equal(run('v0.2.0').status, 1)
})
