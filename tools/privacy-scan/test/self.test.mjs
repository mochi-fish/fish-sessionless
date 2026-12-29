// 扫描器自己的源码和测试也得过公开规则：测试里的脏样本都要在运行时拼，不许写成完整的字面量。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createScanner, configFromDir, makeConfig } from '../index.mjs'
import { FAKE, TOOL } from './helpers.mjs'

test('privacy-scan 目录自扫干净', () => {
  const r = createScanner({ config: configFromDir(TOOL) }).scanDir(TOOL)
  assert.deepEqual(r.findings, [])
})

test('仓库的配置：桥的 dist 过了 1 MiB 不报体积，里面的字照扫；别的大文件照报', () => {
  const root = join(TOOL, '..', '..')
  const pkg = 'packages/fish-bridge/'
  const raw = JSON.parse(readFileSync(join(root, '.privacy-scan.json'), 'utf8'))
  const big = '// 桥\n'.repeat(200_000)
  const leak = `const p = '${['C:', 'Users', FAKE.user, 'x'].join('\\')}'\n`
  const rules = (config, path, text) => {
    const sc = createScanner({ config })
    sc.scanFile(path, Buffer.from(text))
    return sc.result().findings.map((f) => f.rule)
  }
  // ci.yml 在仓库根上扫；release.yml 只扫这个包，把目录前缀去掉再用
  const cut = makeConfig({ allowLarge: raw.allowLarge.filter((p) => p.startsWith(pkg)).map((p) => p.slice(pkg.length)) })
  for (const [config, at] of [[configFromDir(root), pkg], [cut, '']]) {
    assert.deepEqual(rules(config, at + 'dist/fish-bridge.mjs', big), [])
    assert.deepEqual(rules(config, at + 'dist/fish-bridge.mjs', big + leak), ['user-path'])
    assert.deepEqual(rules(config, at + 'dist/other.mjs', big), ['oversize'])
  }
})
