// 仓库层面的几条规矩，从 CONTRIBUTING.md、docs/zh/npm-release.md 的文字改成能跑的检查。
// 用法：node --test tools/test/test-repo-invariants.mjs   （直接 node 跑也行；有失败退 1）
// 只用 Node 自带的模块，只读仓库里的文件，不连网、不写文件。
//
// 查六样：
//   a) 文字文件不带 UTF-8 BOM（privacy-scan 有意不查 BOM，这里补上）
//   b) release.yml 认的标签前缀 = 不 private 的包 = docs/**/npm-release.md 的表
//   c) 要发的包：name、repository、publishConfig、files 都写对
//   d) @mochi-fish/* 的依赖钉精确版本，等于仓库里那个包的 version
//   e) engines.node 的下限不低于 22，工作流里用的 Node 满足它
//   f) 要发的包，CHANGELOG.md 里写了现在这一版
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { closeSync, existsSync, lstatSync, openSync, readFileSync, readSync, readdirSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { dirOf, sectionOf } from '../release-notes.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const REPO_URL = 'git+https://github.com/mochi-fish/fish-sessionless.git'
const MIN_NODE_MAJOR = 22

// 不进仓库的目录（.gitignore 里的依赖、锁、临时目录）不走
const SKIP_DIRS = new Set(['.git', 'node_modules', '.locks', 'tmp', '.tmp', 'coverage'])

const rel = (p) => relative(ROOT, p).split(sep).join('/')
const readText = (p) => readFileSync(join(ROOT, p), 'utf8')
const readJson = (p) => JSON.parse(readText(p))

function walk(dir = ROOT, out = []) {
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, ent.name)
    if (ent.isDirectory()) {
      if (!SKIP_DIRS.has(ent.name)) walk(p, out)
    } else if (ent.isFile() && !lstatSync(p).isSymbolicLink()) {
      out.push(p)
    }
  }
  return out
}
const FILES = walk()

const fail = (rule, fix, problems) =>
  `规矩：${rule}\n改法：${fix}\n不对的地方（${problems.length} 处）：\n  - ${problems.join('\n  - ')}`

// 所有 package.json（fixtures 里给测试用的假依赖不算）
const PACKAGES = FILES
  .map(rel)
  .filter((p) => /(^|\/)package\.json$/.test(p) && !/(^|\/)fixtures\//.test(p))
  .sort()
  .map((p) => ({ file: p, dir: p === 'package.json' ? '.' : p.slice(0, -'/package.json'.length), json: readJson(p) }))
const PUBLISHED = PACKAGES.filter((p) => p.json.private !== true)
const BY_NAME = new Map(PACKAGES.map((p) => [p.json.name, p]))

// ---- a) BOM ----
test('a) 文字文件不带 UTF-8 BOM', () => {
  const head = Buffer.alloc(8192)
  const bad = []
  let text = 0
  for (const p of FILES) {
    const fd = openSync(p, 'r')
    let n
    try { n = readSync(fd, head, 0, head.length, 0) } finally { closeSync(fd) }
    if (head.subarray(0, n).includes(0)) continue // 带 NUL 的当二进制，不看
    text += 1
    if (n >= 3 && head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf) bad.push(rel(p))
  }
  assert.ok(text > 50, `只认出 ${text} 个文字文件，走树可能出错了`)
  assert.deepEqual(bad, [], fail(
    '文件用 UTF-8、不带 BOM（CONTRIBUTING.md「写字的规矩」）。privacy-scan 有意不报 BOM，所以由这条测试查。',
    '把文件开头的 EF BB BF 三个字节删掉，用不写 BOM 的方式另存（编辑器里选「UTF-8」而不是「UTF-8 with BOM」）。',
    bad))
})

// ---- b) 发包的三张表 ----
const RELEASE_YML = '.github/workflows/release.yml'

function releaseTables() {
  const lines = readText(RELEASE_YML).split('\n')
  // 头注释里的表：#   config-v*   packages/config   @mochi-fish/config
  const comment = new Map()
  for (const l of lines) {
    const m = /^#\s+([a-z0-9-]+)-v\*\s+(\S+)\s+(@mochi-fish\/\S+)\s*$/.exec(l)
    if (m) comment.set(m[1], { dir: m[2], name: m[3] })
  }
  // on.push.tags 的列表：      - 'config-v*'
  const tags = []
  for (const l of lines) {
    const m = /^\s+-\s+'([a-z0-9-]+)-v\*'\s*$/.exec(l)
    if (m) tags.push(m[1])
  }
  // 认标签那一步的 case：config|ledger-core|…) dir="packages/$short" ;;
  const cases = new Map()
  for (const l of lines) {
    const m = /^\s+([a-z0-9|-]+)\)\s+dir="([^"]+)"\s*;;\s*$/.exec(l)
    if (!m) continue
    for (const short of m[1].split('|')) cases.set(short, m[2].replace('$short', short))
  }
  return { comment, tags, cases }
}

function docTables() {
  const docs = FILES.map(rel).filter((p) => /^docs\/(.+\/)?npm-release\.md$/.test(p)).sort()
  return docs.map((file) => {
    const rows = new Map()
    for (const l of readText(file).split('\n')) {
      const m = /^\|\s*`([a-z0-9-]+)-v`\s*\|\s*`([^`]+)`\s*\|\s*`(@mochi-fish\/[^`]+)`\s*\|/.exec(l)
      if (m) rows.set(m[1], { dir: m[2], name: m[3] })
    }
    return { file, rows }
  })
}

test('b) release.yml 的标签前缀 = 不 private 的包 = npm-release.md 的表', () => {
  const { comment, tags, cases } = releaseTables()
  const docs = docTables()
  const problems = []
  assert.ok(docs.length > 0, '找不到 docs/**/npm-release.md')
  assert.ok(comment.size > 0 && tags.length > 0 && cases.size > 0, `${RELEASE_YML} 的三处（头注释的表、on.push.tags、认标签的 case）有一处没认出来，格式变了就改这条测试`)

  // 包这一边：前缀就是包名去掉 @mochi-fish/
  const want = new Map()
  for (const p of PUBLISHED) {
    const short = String(p.json.name).replace(/^@mochi-fish\//, '')
    want.set(short, { dir: p.dir, name: p.json.name })
  }
  const show = (m) => [...m].map(([k, v]) => `${k}-v → ${v.dir}（${v.name}）`).sort().join('；')
  const same = (a, b) => show(a) === show(b)

  if (!same(comment, want)) problems.push(`${RELEASE_YML} 头注释的表：${show(comment)}\n    不 private 的包：${show(want)}`)
  const tagSet = [...new Set(tags)].sort().join(',')
  if (tagSet !== [...want.keys()].sort().join(',') || tags.length !== want.size) problems.push(`${RELEASE_YML} 的 on.push.tags：${tags.join(',')}`)
  const caseShow = [...cases].map(([k, d]) => `${k}→${d}`).sort().join(',')
  const wantCase = [...want].map(([k, v]) => `${k}→${v.dir}`).sort().join(',')
  if (caseShow !== wantCase) problems.push(`${RELEASE_YML} 认标签的 case：${caseShow}\n    应该是：${wantCase}`)
  for (const d of docs) {
    if (!same(d.rows, want)) problems.push(`${d.file} 的表：${show(d.rows)}`)
  }
  assert.deepEqual(problems, [], fail(
    '要发的包（package.json 没写 "private": true 的）、release.yml 认的标签（头注释的表、on.push.tags、认标签那一步的 case）、docs/zh/npm-release.md 的表，三边要一样。',
    '加包或改名时三处一起改；不发的包在 package.json 写 "private": true。',
    problems))
})

// ---- c) 发包的字段 ----
test('c) 要发的包：name、repository、publishConfig、files', () => {
  const problems = []
  for (const p of PUBLISHED) {
    const j = p.json
    const at = p.file
    if (!/^@mochi-fish\/[a-z0-9-]+$/.test(String(j.name))) problems.push(`${at}：name 是 ${JSON.stringify(j.name)}，要是 @mochi-fish/<短名>`)
    if (!/^\d+\.\d+\.\d+$/.test(String(j.version))) problems.push(`${at}：version 是 ${JSON.stringify(j.version)}，要是 x.y.z`)
    const r = j.repository
    if (!r || typeof r !== 'object') {
      problems.push(`${at}：没有 repository 对象`)
    } else {
      if (r.type !== 'git') problems.push(`${at}：repository.type 是 ${JSON.stringify(r.type)}，要是 "git"`)
      if (r.url !== REPO_URL) problems.push(`${at}：repository.url 是 ${JSON.stringify(r.url)}，要一字不差是 ${REPO_URL}`)
      if (r.directory !== p.dir) problems.push(`${at}：repository.directory 是 ${JSON.stringify(r.directory)}，要是 ${JSON.stringify(p.dir)}`)
    }
    if (j.publishConfig?.access !== 'public') problems.push(`${at}：publishConfig.access 要是 "public"`)
    if (!Array.isArray(j.files) || j.files.length === 0) {
      problems.push(`${at}：files 要是不空的数组`)
    } else {
      if (!j.files.includes('LICENSE')) problems.push(`${at}：files 里没有 LICENSE`)
      for (const f of j.files) {
        // dist/ 由 build 脚本现生成、不进仓库
        if (/^dist(\/|$)/.test(f) && j.scripts?.build) continue
        if (!existsSync(join(ROOT, p.dir, f))) problems.push(`${at}：files 里的 ${f} 在 ${p.dir} 里不存在`)
      }
    }
  }
  assert.ok(PUBLISHED.length > 0, '一个要发的包都没认出来')
  assert.deepEqual(problems, [], fail(
    `要发的包（没写 "private": true）name 是 @mochi-fish/<短名>；repository 是 { type: "git", url: "${REPO_URL}", directory: <包目录> }（可信发布拿 url 一字不差地比）；publishConfig.access 是 "public"；files 不空、带 LICENSE、列的东西都在（build 现生成的 dist/ 除外）。见 docs/zh/npm-release.md。`,
    '照上面逐个改 package.json；不打算发的包写 "private": true。',
    problems))
})

// ---- d) 兄弟包的依赖钉精确版本 ----
test('d) @mochi-fish/* 的依赖钉精确版本，等于仓库里那个包的 version', () => {
  const problems = []
  let seen = 0
  for (const p of PACKAGES) {
    for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
      for (const [dep, spec] of Object.entries(p.json[field] ?? {})) {
        if (!dep.startsWith('@mochi-fish/')) continue
        seen += 1
        const sib = BY_NAME.get(dep)
        if (!sib) { problems.push(`${p.file}：${field}.${dep} 在仓库里找不到这个包`); continue }
        if (spec !== sib.json.version) problems.push(`${p.file}：${field}.${dep} 写的是 ${JSON.stringify(spec)}，${sib.file} 的 version 是 ${sib.json.version}`)
      }
    }
  }
  assert.ok(seen > 0, '一个 @mochi-fish/* 的依赖都没认出来')
  assert.deepEqual(problems, [], fail(
    '依赖仓库里别的 @mochi-fish 包，要写精确版本（不带 ^、~、范围），并且等于那个包现在的 version（docs/zh/npm-release.md「版本怎么定」）。',
    '把依赖版本改成兄弟包 package.json 里的 version；兄弟包要发新版，就先改它、先发它，再改依赖它的包。',
    problems))
})

// ---- e) Node 版本 ----
// 版本写法：'22'、'22.15'、'22.15.0'；缺的位当「这一位最新的」
const parseVer = (s) => String(s).split('.').map(Number)
const ciSatisfies = (ci, lb) => {
  for (let i = 0; i < 3; i += 1) {
    if (ci[i] === undefined) return true
    const want = lb[i] ?? 0
    if (ci[i] !== want) return ci[i] > want
  }
  return true
}

test('e) engines.node 的下限不低于 22，工作流里用的 Node 满足它', () => {
  const problems = []
  const bounds = []
  for (const p of PACKAGES) {
    const e = p.json.engines?.node
    if (e === undefined) {
      if (p.json.private !== true) problems.push(`${p.file}：要发的包没写 engines.node`)
      continue
    }
    const m = /^>=\s*(\d+(?:\.\d+){0,2})$/.exec(String(e).trim())
    if (!m) { problems.push(`${p.file}：engines.node 是 ${JSON.stringify(e)}，这里只认「>=版本」一种写法`); continue }
    const lb = parseVer(m[1])
    if (lb[0] < MIN_NODE_MAJOR) problems.push(`${p.file}：engines.node 是 ${e}，下限低于 ${MIN_NODE_MAJOR}`)
    bounds.push({ file: p.file, spec: e, lb, published: p.json.private !== true })
  }
  // 工作流里 setup-node 用的版本
  const wfDir = join(ROOT, '.github', 'workflows')
  const wfs = existsSync(wfDir) ? readdirSync(wfDir).filter((n) => /\.ya?ml$/.test(n)).sort() : []
  let nodes = 0
  for (const wf of wfs) {
    for (const l of readText(`.github/workflows/${wf}`).split('\n')) {
      const m = /^\s*node-version:\s*['"]?([0-9][0-9.]*)['"]?\s*(#.*)?$/.exec(l)
      if (!m) continue
      nodes += 1
      const ci = parseVer(m[1])
      if (ci[0] < MIN_NODE_MAJOR) problems.push(`.github/workflows/${wf}：node-version ${m[1]} 低于 ${MIN_NODE_MAJOR}`)
      // release.yml 只给要发的包用；别的工作流跑全部测试，要满足所有包
      for (const b of bounds) {
        if (wf.startsWith('release') && !b.published) continue
        if (!ciSatisfies(ci, b.lb)) problems.push(`.github/workflows/${wf}：node-version ${m[1]} 不满足 ${b.file} 的 engines.node ${b.spec}`)
      }
    }
  }
  assert.ok(nodes > 0, '工作流里一个 node-version 都没认出来')
  assert.deepEqual(problems, [], fail(
    `Node ${MIN_NODE_MAJOR} 起（CONTRIBUTING.md「测试」）：每个 package.json 的 engines.node 写成「>=版本」，下限不低于 ${MIN_NODE_MAJOR}；工作流 setup-node 的 node-version 要满足这些下限（只写大版本时按那个大版本最新的算）。`,
    '抬 engines.node，或者改工作流的 node-version；两边一起看。',
    problems))
})

// ---- f) 更新日志 ----
test('f) 要发的包，CHANGELOG.md 里写了现在这一版', () => {
  const problems = []
  for (const p of PUBLISHED) {
    const short = String(p.json.name).replace(/^@mochi-fish\//, '')
    if (dirOf(short) !== p.dir) problems.push(`tools/release-notes.mjs 以为 ${short} 在 ${dirOf(short)}，其实在 ${p.dir}`)
    const file = `${p.dir}/CHANGELOG.md`
    if (!existsSync(join(ROOT, file))) problems.push(`没有 ${file}`)
    else if (!sectionOf(readText(file), p.json.version)) problems.push(`${file} 里没有 ${p.json.version}`)
  }
  assert.deepEqual(problems, [], fail(
    '要发的包，package.json 里现在的 version 在同目录的 CHANGELOG.md 里要有一节、不是空的。发版时 GitHub Release 的正文就是这一节（docs/zh/npm-release.md「之后发新版」）。',
    '在 CHANGELOG.md 最上面加「## <版本>」，写这一版改了什么。',
    problems))
})
