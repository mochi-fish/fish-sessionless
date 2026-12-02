// tools/link-check.mjs 的测试：在临时目录里造一个小仓库，好链接、坏链接各放几种。
// 用法：node tools/test/test-link-check.mjs        （看 PASS / FAIL 行，有失败退 1）
// 要有 git（只 init、不提交）；没有 git 的那一遍走目录。
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const LC = resolve(HERE, '..', 'link-check.mjs')
const T = mkdtempSync(join(tmpdir(), 'link-check-test-'))

let pass = 0
let fail = 0
const check = (id, ok, what, detail = '') => {
  if (ok) pass += 1; else fail += 1
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id}) ${what}${detail ? ` (${detail})` : ''}`)
}
const put = (root, rel, text) => { const p = join(root, rel); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text) }
const run = (args) => {
  const r = spawnSync(process.execPath, [LC, ...args], { encoding: 'utf8', timeout: 60000 })
  return { code: r.status, out: String(r.stdout) + String(r.stderr) }
}
const git = (root, ...args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' })

function good(root) {
  put(root, 'README.md', [
    '# 仓库',
    '',
    '见[文档](docs/a.md)、[小节](docs/a.md#第二节怎么用)、[重名的第二个](docs/a.md#例子-1)、[英文标题](docs/a.md#getting-started-v2)。',
    '本页的[开头](#仓库)、[显式锚点](docs/a.md#here)、[目录](docs/)、[带尖括号的](<docs/a b.md>)、[标题里有行内代码](docs/a.md#im_send-的结果vrc)。',
    '[GitHub 上的](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/a.md#例子)、[外部的](https://example.invalid/nothing.md)、[邮件](mailto:x@example.invalid)。',
    '<img src="docs/pic.svg" alt="">',
    '',
    '[参考式]: docs/a.md',
    '',
    '```md',
    '[围栏里的不查](missing.md)',
    '```',
    '行内代码不查：`[x](missing.md)`。',
  ].join('\n'))
  put(root, 'docs/a.md', [
    '# A',
    '## 第二节：怎么用',
    '## 例子',
    '## 例子',
    '## Getting **Started** (v2)',
    '## `im_send` 的结果（`vrc`）',
    '<a id="here"></a>',
    '回到[根](../README.md)。',
  ].join('\n'))
  put(root, 'docs/a b.md', '# 空格\n')
  put(root, 'docs/pic.svg', '<svg/>\n')
}

// 1. 全是好链接
const R1 = join(T, 'good')
mkdirSync(R1)
good(R1)
const hasGit = git(R1, 'init', '-q').status === 0
let r = run([R1])
check('a1', r.code === 0, '好链接：退 0', `退 ${r.code} ${r.out.trim()}`)
check('a2', /坏的 0 个/.test(r.out), '好链接：报 0 个坏的')
check('a3', /查了 3 个文件/.test(r.out), '只查 .md（3 个）', r.out.split('\n')[0])

// 2. 坏链接，各种
const R2 = join(T, 'bad')
mkdirSync(R2)
good(R2)
put(R2, 'docs/bad.md', [
  '# 坏的',
  '[没有的文件](nothing.md)',
  '[没有的锚点](a.md#没有这节)',
  '[出仓库](../../outside.md)',
  '[GitHub 上没有的](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/gone.md)',
  '[本页没有的](#nope)',
].join('\n'))
git(R2, 'init', '-q')
r = run([R2])
check('b1', r.code === 1, '坏链接：退 1', `退 ${r.code}`)
check('b2', /docs\/bad\.md:2 不存在：nothing\.md/.test(r.out), '报出没有的文件和行号')
check('b3', /docs\/bad\.md:3 锚点没有：a\.md#没有这节/.test(r.out), '报出没有的锚点')
check('b4', /docs\/bad\.md:4 指到仓库外面/.test(r.out), '报出指到仓库外面的')
check('b5', /docs\/bad\.md:5 不存在：https:\/\/github\.com/.test(r.out), '报出 GitHub 上没有的')
check('b6', /docs\/bad\.md:6 锚点没有：#nope/.test(r.out), '报出本页没有的锚点')
check('b7', /坏的 5 个/.test(r.out), '一共 5 个', r.out.split('\n')[0])

// 3. --repo-url：换了仓库地址，原来那个地址的链接当外部的
r = run([R2, '--repo-url', 'https://github.com/someone/else'])
check('c1', /坏的 4 个/.test(r.out), '换了 --repo-url：mochi-fish 的链接不查', r.out.split('\n')[0])

// 4. 被 .gitignore 忽略的不查（要 git）
if (hasGit) {
  const R4 = join(T, 'ignored')
  mkdirSync(R4)
  good(R4)
  put(R4, 'dist/x.md', '[坏的](nothing.md)\n')
  put(R4, '.gitignore', '/dist/\n')
  put(R4, 'node_modules/y/README.md', '[坏的](nothing.md)\n')
  git(R4, 'init', '-q')
  r = run([R4])
  check('d1', r.code === 0, '.gitignore 忽略的、node_modules 里的不查', r.out.trim())
} else {
  console.log('（没有 git：跳过 d1）')
}

// 5. 不是 git 仓库：自己走目录，node_modules 照样跳过
const R5 = join(T, 'nogit')
mkdirSync(R5)
good(R5)
put(R5, 'node_modules/y/README.md', '[坏的](nothing.md)\n')
put(R5, 'more/b.md', '[坏的](nothing.md)\n')
r = spawnSync(process.execPath, [LC, R5], { encoding: 'utf8', env: { ...process.env, GIT_DIR: join(T, 'no-such-git-dir'), GIT_CEILING_DIRECTORIES: T } })
const out5 = String(r.stdout)
check('e1', r.status === 1 && /more\/b\.md:1 不存在/.test(out5) && !/node_modules/.test(out5), '不是 git 仓库：走目录、跳过 node_modules', out5.trim())

// 6. 参数
r = run([join(T, 'no-such-dir')])
check('f1', r.code === 2, '根目录不存在：退 2', `退 ${r.code}`)
r = run([R1, '--repo-url', 'https://example.invalid/x'])
check('f2', r.code === 2, '--repo-url 不是 GitHub 仓库地址：退 2', `退 ${r.code}`)
r = run([R1, '--what'])
check('f3', r.code === 2, '不认识的参数：退 2', `退 ${r.code}`)

rmSync(T, { recursive: true, force: true })
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
