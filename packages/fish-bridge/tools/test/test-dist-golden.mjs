// 构建出来的 dist/fish-bridge.mjs 和正式的黄金请求（tools/golden-request/golden/dist-request.json）比一遍。
// 不一样就是桥在请求期给她看的字变了：确实该变就重出（node tools/golden-request/dist-golden.mjs write），不该变就是回归。
// 没有 dist（没构建）、没有黄金文件、解析不到 @mochi-fish/config（仓库外跑又没设 FISH_DEPS_DIR）时跳过。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadConfigPkg } from '../_lib/deps.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const GR = join(HERE, '..', 'golden-request')
const DIST = join(HERE, '..', '..', 'dist', 'fish-bridge.mjs')
const GOLDEN = join(GR, 'golden', 'dist-request.json')
const { mod: CFG } = await loadConfigPkg()
const skip = !existsSync(DIST) ? '没有 dist/fish-bridge.mjs（先构建）'
  : !existsSync(GOLDEN) ? '没有黄金文件（node tools/golden-request/dist-golden.mjs write）'
    : CFG === null ? '解析不到 @mochi-fish/config（设 FISH_DEPS_DIR）' : false

test('dist 的请求期改写和黄金文件一样', { skip }, () => {
  const g = JSON.parse(readFileSync(GOLDEN, 'utf8'))
  assert.deepEqual(g.identity, { ok: true, why: null }, '黄金文件是拿桥认得的身份配置出的')
  assert.deepEqual(g.stray, [], '黄金文件里没有桥抛出来的错')
  assert.deepEqual(g.fetchBlocked, [], '黄金文件里桥没想连网')
  const r = spawnSync(process.execPath, [join(GR, 'dist-golden.mjs'), 'check'], { encoding: 'utf8', timeout: 300_000 })
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`.slice(-4000))
})
