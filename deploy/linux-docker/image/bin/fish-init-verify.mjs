#!/usr/bin/env node
// fish-init-verify.mjs —— 核 init 或升级装上的东西（只读；写一份 JSON 记录）。
//   --home <HOME> --profile <name> --pkgs <dir with manifest.json> --out <file>
// 核的：
//   - 每个 tgz：装进 node_modules/<name>/ 的文件和 tgz 里 package/ 下的文件逐个 sha256 一致（不多不少；包里嵌的 node_modules/ 不算）
//   - 装上的版本 = manifest 记的版本；profile 的 package.json 依赖里有它；包声明了 dsh.bundle 的，bundles 里有它
//     （没声明的，比如桥，宿主只当普通依赖装，靠 cordis.patch.yml 里那一项挂上）
//   - 插件钉精确版本的 @mochi-fish/ 依赖（config、audience、ledger-core、reldate）：从插件自己的目录按 Node 的规则解析
//     （和插件运行时找它们的办法一样），装上的版本 = 钉的版本
//   - manifest 是 schema 2，而且钉了证据账插件 @mochi-fish/fish-ledger
//   - 记 profile 的 package.json、pnpm-lock.yaml、pnpm-workspace.yaml、cordis.patch.yml、compatibility.json 的 sha256，
//     以及 node_modules 顶层每个包的版本（整棵树的文件清单另算一个 sha256）
import { readFileSync, writeFileSync, readdirSync, lstatSync, existsSync, mkdtempSync, rmSync, realpathSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, v, i, a) => (i % 2 === 0 ? acc.concat([[v.replace(/^--/, ''), a[i + 1]]]) : acc), []))
for (const k of ['home', 'profile', 'pkgs', 'out']) if (!args[k]) { console.error(`missing --${k}`); process.exit(2) }

const sha = (buf) => createHash('sha256').update(buf).digest('hex')
const shaFile = (p) => sha(readFileSync(p))
function walk (root, { skipNodeModules = true } = {}) {
  const out = []
  const go = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.isDirectory()) { if (skipNodeModules && e.name === 'node_modules') continue; go(p) } else if (e.isFile()) out.push(p)
      else if (e.isSymbolicLink()) out.push(p)
    }
  }
  go(root)
  return out
}
const rel = (root, p) => relative(root, p).split(sep).join('/')

const manifest = JSON.parse(readFileSync(join(args.pkgs, 'manifest.json'), 'utf8'))
const P = join(args.home, '.dsh', 'profiles', args.profile)
const NM = join(P, 'node_modules')
const result = { at: new Date().toISOString(), profile: args.profile, ok: true, problems: [], plugins: [], profileFiles: {}, topLevel: {} }
const problem = (s) => { result.ok = false; result.problems.push(s) }
if (manifest.schema !== 2 || !Array.isArray(manifest.plugins)) { console.error('manifest.json is not schema 2 (re-run bin/fetch-pkgs.sh)'); process.exit(2) }
if (!manifest.plugins.some((p) => p?.name === '@mochi-fish/fish-ledger')) problem('@mochi-fish/fish-ledger: not pinned in manifest')
const EXACT = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/

const pkgJson = JSON.parse(readFileSync(join(P, 'package.json'), 'utf8'))
result.bundles = pkgJson?.dsh?.profile?.bundles ?? null
result.dependencies = pkgJson.dependencies ?? {}

for (const p of manifest.plugins) {
  const r = { name: p.name, wantVersion: p.version, tgz: p.tgz }
  const tgzPath = join(args.pkgs, p.tgz)
  r.tgzSha256 = shaFile(tgzPath)
  if (r.tgzSha256 !== p.sha256) problem(`${p.name}: tgz sha256 ${r.tgzSha256} != manifest ${p.sha256}`)
  const dir = join(NM, ...p.name.split('/'))
  if (!existsSync(join(dir, 'package.json'))) { problem(`${p.name}: not installed`); result.plugins.push(r); continue }
  const installed = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  r.installedVersion = installed.version
  if (r.installedVersion !== p.version) problem(`${p.name}: installed ${r.installedVersion} != ${p.version}`)
  if (!(p.name in result.dependencies)) problem(`${p.name}: not in profile dependencies`)
  r.spec = result.dependencies[p.name] ?? null
  r.bundle = installed?.dsh?.bundle !== undefined
  if (r.bundle && (!Array.isArray(result.bundles) || !result.bundles.includes(p.name))) problem(`${p.name}: not in dsh.profile.bundles`)
  r.deps = {}
  // 从真实路径解析（pnpm 的符号链接布局里依赖在真实位置旁边；插件在 DSH 里也是这样找它们的）
  const req = createRequire(realpathSync(join(dir, 'package.json')))
  for (const [dep, spec] of Object.entries(installed.dependencies ?? {})) {
    if (!dep.startsWith('@mochi-fish/')) continue
    if (!EXACT.test(spec)) { problem(`${p.name}: dependency ${dep} is not pinned to an exact version (${spec})`); continue }
    let v = null
    try { v = JSON.parse(readFileSync(req.resolve(`${dep}/package.json`), 'utf8')).version } catch { /* 解析不出来 */ }
    r.deps[dep] = v
    if (v !== spec) problem(`${p.name}: dependency ${dep} resolves to ${v ?? 'nothing'}, pinned ${spec}`)
  }
  const tmp = mkdtempSync(join(tmpdir(), 'fish-verify-'))
  try {
    execFileSync('tar', ['-xzf', tgzPath, '-C', tmp], { stdio: 'ignore' })
    const src = join(tmp, 'package')
    const want = new Map(walk(src, { skipNodeModules: false }).map(f => [rel(src, f), shaFile(f)]))
    const have = new Map(walk(dir).map(f => [rel(dir, f), lstatSync(f).isSymbolicLink() ? 'symlink' : shaFile(f)]))
    let same = 0; const diff = []; const missing = []; const extra = []
    for (const [k, v] of want) { if (!have.has(k)) missing.push(k); else if (have.get(k) === v) same++; else diff.push(k) }
    for (const k of have.keys()) if (!want.has(k)) extra.push(k)
    r.files = { inTgz: want.size, installed: have.size, same, diff: diff.slice(0, 20), missing: missing.slice(0, 20), extra: extra.slice(0, 20), diffCount: diff.length, missingCount: missing.length, extraCount: extra.length }
    if (diff.length || missing.length || extra.length) problem(`${p.name}: installed files differ from tgz (diff ${diff.length}, missing ${missing.length}, extra ${extra.length})`)
  } finally { rmSync(tmp, { recursive: true, force: true }) }
  result.plugins.push(r)
}

for (const f of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'cordis.patch.yml', 'compatibility.json']) {
  const p = join(P, f)
  result.profileFiles[f] = existsSync(p) ? shaFile(p) : null
}
if (!result.profileFiles['pnpm-lock.yaml']) problem('no pnpm-lock.yaml')

if (existsSync(NM)) {
  for (const e of readdirSync(NM, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue
    const names = e.name.startsWith('@') ? readdirSync(join(NM, e.name)).map(n => `${e.name}/${n}`) : [e.name]
    for (const n of names) {
      const pj = join(NM, ...n.split('/'), 'package.json')
      if (existsSync(pj)) { try { result.topLevel[n] = JSON.parse(readFileSync(pj, 'utf8')).version } catch { result.topLevel[n] = '?' } }
    }
  }
  const all = walk(NM, { skipNodeModules: false }).map(f => `${lstatSync(f).isSymbolicLink() ? 'symlink' : shaFile(f)}  ${rel(NM, f)}`).sort()
  result.nodeModules = { files: all.length, manifestSha256: sha(all.join('\n') + '\n') }
}

writeFileSync(args.out, JSON.stringify(result, null, 2) + '\n')
console.log(JSON.stringify({ ok: result.ok, problems: result.problems, plugins: result.plugins.map(p => ({ name: p.name, v: p.installedVersion, same: p.files?.same, inTgz: p.files?.inTgz })), lock: result.profileFiles['pnpm-lock.yaml'] }))
process.exit(result.ok ? 0 : 1)
