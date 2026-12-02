// .privacy-scan.json 的 built（构建产物）：少跑几条在第三方代码里大片误报的公开规则，别的照跑。
// 脏样本都在运行时拼（self.test.mjs 拿公开规则扫本目录）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { createScanner, makeConfig, formatReport, buildFingerprintSet, FP_DEFAULTS, validateLayer, looksFakeSecret, configFromCommit, revParse } from '../index.mjs'
import { FAKE, HER_LINES, winHome, ip, mail, randomAlnum, tmp, rmrf, writeTree, gitInit, gitCommitAll, runScan } from './helpers.mjs'

const BUILT = { built: ['dist/**'] }

function scan (files, raw = BUILT, opts = {}) {
  const sc = createScanner({ config: makeConfig(raw), ...opts })
  for (const [p, c] of Object.entries(files)) sc.scanFile(p, Buffer.isBuffer(c) ? c : Buffer.from(c))
  return sc.result()
}
const keys = (r) => r.findings.map((f) => `${f.rule}:${f.path}`).sort()

/** 像真的随机串：混着字母和数字、不带「假」字样（随机串偶尔撞上 abcd、1234 这类，重抽） */
function realish (n) {
  for (;;) {
    const s = randomAlnum(n)
    if (!looksFakeSecret(s) && /[A-Za-z]/.test(s) && /\d/.test(s)) return s
  }
}

// 第三方库里常见的几种误报（都是编的）：许可头里的邮箱、号码上下文里的长数字、内网地址、口令赋值、超大文件
const noisy = () => [
  `// Copyright (c) ${mail('zed', 'gmail.com')}`,
  `const uid = ${FAKE.qq} // 码位表`,
  `fetch('http://${ip(192, 168, 50, 9)}:8000/x')`,
  `this.password = '${realish(24)}'`,
].join('\n') + '\n'

test('built：qq-context、email、private-ip、secret 的赋值写法不跑；同样的内容不在 built 里照报', () => {
  const r = scan({ 'dist/vendor.js': noisy(), 'src/vendor.js': noisy() })
  assert.deepEqual(keys(r), ['email:src/vendor.js', 'private-ip:src/vendor.js', 'qq-context:src/vendor.js', 'secret:src/vendor.js'])
  assert.equal(r.stats.built, 1)
  assert.equal(r.stats.suppressed, 0) // 没跑的规则不算放过
})

test('built：oversize 不跑；不在 built 里照报', () => {
  const big = 'x'.repeat(200) + '\n'
  const r = scan({ 'dist/big.js': big, 'src/big.js': big }, { built: ['dist/**'], maxBytes: 64 })
  assert.deepEqual(keys(r), ['oversize:src/big.js'])
})

test('built：user-path、lan-host、像真凭据的形状照抓', () => {
  const shape = 'ghp_' + realish(36)
  const r = scan({
    'dist/a.js': `const root = '${winHome()}'\n`,
    'dist/b.js': `const host = '${FAKE.host}.lan'\n`,
    'dist/c.js': `const t = '${shape}'\n`,
  })
  assert.deepEqual(keys(r), ['lan-host:dist/b.js', 'secret:dist/c.js', 'user-path:dist/a.js'])
})

test('built：私有层、原话指纹、禁发关键词照抓（qq-context 不跑，真号照样被私有层认出来）', () => {
  const key = randomBytes(32)
  const fp = { key, ...FP_DEFAULTS }
  const layer = validateLayer({
    key,
    terms: [{ kind: 'qq', value: FAKE.qq }, { kind: 'nick', value: FAKE.cjkName }],
    fingerprints: [{ rule: 'her-words', set: buildFingerprintSet(HER_LINES, fp), ...fp }],
    allowIds: new Set(),
    health: { ok: true, problems: [], counts: {} },
  })
  const word = 'zebra' + 'quartz'
  const extraTerms = [{ kind: 'embargo', value: word, label: 'embargo#3', layer: 'embargo' }]
  const r = scan({
    'dist/a.js': `const uid = ${FAKE.qq}\n`,
    'dist/b.js': `// ${FAKE.cjkName}\n`,
    'dist/c.js': `const s = '${HER_LINES[0]}'\n`,
    'dist/d.js': `// ${word}\n`,
  }, BUILT, { layer, extraTerms })
  assert.deepEqual(keys(r), ['embargo#3:dist/d.js', 'her-words:dist/c.js', 'private:nick:dist/b.js', 'private:qq:dist/a.js'])
  assert.ok(!r.findings.some((f) => f.layer === 'public'))
})

test('built：转义写法那一遍同样不跑那几条（email 写成反斜杠 u 也不报），照跑的照报', () => {
  const B = '\\'
  const escMail = 'zed' + B + 'u0040gmail.com'
  const r = scan({ 'dist/a.js': `x = '${escMail}'\n`, 'src/a.js': `x = '${escMail}'\n` })
  assert.deepEqual(keys(r), ['email:src/a.js'])
  assert.equal(r.findings[0].viaEscape, true)
  const r2 = scan({ 'dist/b.js': `p = '${winHome(FAKE.user, B + B)}'\n` })
  assert.deepEqual(keys(r2), ['user-path:dist/b.js'])
})

test('built：路径名本身照全套规则扫', () => {
  const p = `dist/${mail('zed', 'gmail.com')}/a.js`
  const r = scan({ [p]: 'ok\n' })
  assert.deepEqual(r.findings.map((f) => `${f.rule}:${f.inPathName === true}`), ['email:true'])
})

test('built 的写法：要指到具体的目录或文件，只写通配符的拒', () => {
  for (const ok of [['dist/**'], ['**/dist/**'], ['packages/x/dist/fish-bridge.mjs'], ['build'], ['packages/*/dist/*.mjs']]) {
    assert.equal(makeConfig({ built: ok }).built.length, ok.length, ok[0])
  }
  for (const bad of [['**'], ['**/*'], ['**/*.js'], ['*'], ['*.min.js'], ['../x/**'], [''], [3], '**']) {
    assert.throws(() => makeConfig({ built: bad }), /built/, JSON.stringify(bad))
  }
  assert.deepEqual(makeConfig({}).built, [])
})

test('git 模式：历史版本也按真路径认 built；不在 built 里的历史版本照报；built 里的 user-path 历史版本照报', () => {
  const d = tmp('git-built')
  try {
    gitInit(d)
    writeTree(d, {
      '.privacy-scan.json': JSON.stringify(BUILT),
      'dist/app.js': noisy(),
      'src/a.js': `// ${mail('zed', 'gmail.com')}\n`,
    })
    gitCommitAll(d, 'add')
    writeTree(d, { 'dist/app.js': noisy() + `const root = '${winHome()}'\n`, 'src/a.js': '// 去掉了\n' })
    gitCommitAll(d, 'edit')
    writeTree(d, { 'dist/app.js': noisy() })
    gitCommitAll(d, 'edit again')
    const head = revParse(d, 'HEAD')
    const r = createScanner({ config: configFromCommit(d, head) }).scanGit(d, { revs: [head] })
    const k = r.findings.map((f) => `${f.rule}:${f.path.replace(/@[0-9a-f]{10}/, '@X')}`).sort()
    assert.deepEqual(k, ['email:src/a.js @X（历史）', 'user-path:dist/app.js @X（历史）'])
    assert.equal(r.stats.built, 3)
    assert.match(formatReport(r), /3 个文件按构建产物扫/)
  } finally { rmrf(d) }
})

test('git 模式：built 从要推的提交里取，工作树里加的不算', () => {
  const d = tmp('git-built-cfg')
  try {
    gitInit(d)
    writeTree(d, { 'dist/app.js': `// ${mail('zed', 'gmail.com')}\n` })
    gitCommitAll(d, 'add')
    writeFileSync(join(d, '.privacy-scan.json'), JSON.stringify(BUILT))
    const head = revParse(d, 'HEAD')
    assert.equal(createScanner({ config: configFromCommit(d, head) }).scanGit(d, { revs: [head] }).findings.length, 1)
    gitCommitAll(d, 'built')
    const h2 = revParse(d, 'HEAD')
    assert.equal(createScanner({ config: configFromCommit(d, h2) }).scanGit(d, { revs: [h2] }).findings.length, 0)
  } finally { rmrf(d) }
})

test('命令行：目录模式认根上的 built；built 里有真泄漏照样退 1', () => {
  const d = tmp('cli-built')
  try {
    writeTree(d, { '.privacy-scan.json': JSON.stringify(BUILT), 'dist/vendor.js': noisy() })
    assert.equal(runScan([d]).status, 0)
    writeTree(d, { 'dist/vendor.js': noisy() + `const root = '${winHome()}'\n` })
    const r = runScan([d, '--json'])
    assert.equal(r.status, 1)
    assert.deepEqual(JSON.parse(r.stdout).findings.map((f) => f.rule), ['user-path'])
    writeTree(d, { '.privacy-scan.json': JSON.stringify({ built: ['**'] }) })
    assert.equal(runScan([d]).status, 2)
  } finally { rmrf(d) }
})
