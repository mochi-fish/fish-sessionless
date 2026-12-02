#!/usr/bin/env node
// 查仓库里 Markdown 文件的链接：相对链接指的文件在不在、#锚点在不在、指向本仓库 main 分支的 GitHub 链接在不在。
// 用法：node tools/link-check.mjs [仓库根，缺省当前目录] [--repo-url https://github.com/<组织>/<仓库>]
// 只用 Node 自带的模块，不连网：外部链接（http、mailto 这类）一律不查。
// 退出码：0 没有坏链接；1 有坏链接；2 参数不对、根目录不存在。
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const DEFAULT_REPO_URL = 'https://github.com/mochi-fish/fish-sessionless'

function usage(msg) {
  if (msg) console.error(msg)
  console.error('用法：node tools/link-check.mjs [仓库根] [--repo-url https://github.com/<组织>/<仓库>]')
  process.exit(2)
}

let rootArg = null
let repoUrl = DEFAULT_REPO_URL
const argv = process.argv.slice(2)
for (let i = 0; i < argv.length; i++) {
  const a = argv[i]
  if (a === '--repo-url') {
    repoUrl = argv[++i]
    if (!repoUrl || !/^https:\/\/github\.com\/[^/]+\/[^/]+$/.test(repoUrl.replace(/\/+$/, ''))) usage('--repo-url 要写成 https://github.com/<组织>/<仓库>')
  } else if (a === '-h' || a === '--help') usage()
  else if (a.startsWith('-')) usage(`不认识的参数：${a}`)
  else if (rootArg === null) rootArg = a
  else usage('只收一个仓库根')
}
const root = path.resolve(rootArg ?? '.')
if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) usage(`根目录不存在：${root}`)
const GH = repoUrl.replace(/\/+$/, '') + '/'

// 文件清单：在 git 仓库里就用 git 的清单（跟踪的 + 没跟踪但没被忽略的），不然自己走一遍目录。
function listFiles() {
  try {
    const out = execFileSync('git', ['-C', root, 'ls-files', '-co', '--exclude-standard', '-z', '--', '*.md'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    return out.split('\0').filter(Boolean).filter((f) => !f.split('/').includes('node_modules')).sort()
  } catch {
    const found = []
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.name === 'node_modules' || e.name === '.git') continue
        const p = path.join(dir, e.name)
        if (e.isDirectory()) walk(p)
        else if (e.isFile() && e.name.endsWith('.md')) found.push(path.relative(root, p).split(path.sep).join('/'))
      }
    }
    walk(root)
    return found.sort()
  }
}

// 围栏代码块里的行不查。给出 [行号, 抹掉行内代码（反引号里的）以后的行, 原行]。
function* proseLines(text) {
  let fence = null
  const lines = text.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const m = /^\s{0,3}(`{3,}|~{3,})/.exec(line)
    if (m) {
      if (fence === null) fence = m[1]
      else if (m[1][0] === fence[0] && m[1].length >= fence.length) fence = null
      continue
    }
    if (fence !== null) continue
    yield [i + 1, line.replace(/(`+)(?:(?!\1).)+?\1/g, ''), line]
  }
}

// GitHub 给标题生成锚点的规则：取显示出来的字（行内代码里的字也算），转小写，去掉标点（连字符、下划线留着），空格换成连字符；重名的依次加 -1、-2。
const slugCache = new Map()
function anchorsOf(file) {
  if (slugCache.has(file)) return slugCache.get(file)
  const set = new Set()
  const seen = new Map()
  const text = fs.readFileSync(file, 'utf8')
  for (const [, , line] of proseLines(text)) {
    const m = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(line)
    if (!m) continue
    const shown = m[1]
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/<[^>]+>/g, '')
      .replace(/(\*\*|__)(.+?)\1/g, '$2')
    const s = shown.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '').replace(/ /g, '-')
    const n = seen.get(s) ?? 0
    seen.set(s, n + 1)
    set.add(n ? `${s}-${n}` : s)
  }
  for (const m of text.matchAll(/<a\s+(?:id|name)="([^"]+)"/g)) set.add(m[1].toLowerCase())
  slugCache.set(file, set)
  return set
}

function targetsOf(line) {
  const out = []
  for (const m of line.matchAll(/\]\(\s*(?:<([^>]+)>|([^)\s]+))(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g)) out.push(m[1] ?? m[2])
  for (const m of line.matchAll(/\b(?:href|src)="([^"]+)"/g)) out.push(m[1])
  const ref = /^\s{0,3}\[[^\]]+\]:\s*<?([^\s>]+)>?/.exec(line)
  if (ref) out.push(ref[1])
  return out
}

const files = listFiles()
const bad = []
let count = 0
const inRoot = (p) => { const r = path.relative(root, p); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)) }
for (const f of files) {
  const abs = path.join(root, f)
  for (const [lineNo, line] of proseLines(fs.readFileSync(abs, 'utf8'))) {
    for (const raw of targetsOf(line)) {
      let t = raw
      let base = path.dirname(abs)
      if (t.startsWith(GH)) {
        const m = /^(?:blob|tree)\/main\/(.*)$/.exec(t.slice(GH.length))
        if (!m) continue
        t = m[1]
        base = root
      } else if (/^[a-z][a-z0-9+.-]*:/i.test(t) || t.startsWith('//')) continue
      count++
      const hash = t.indexOf('#')
      const p0 = hash < 0 ? t : t.slice(0, hash)
      const anchor = hash < 0 ? undefined : t.slice(hash + 1)
      let p
      try { p = decodeURIComponent(p0.replace(/\?.*$/, '')) } catch { bad.push(`${f}:${lineNo} 编码不对：${raw}`); continue }
      const target = p === '' ? abs : path.resolve(p.startsWith('/') ? root : base, p.replace(/^\/+/, ''))
      if (!inRoot(target)) { bad.push(`${f}:${lineNo} 指到仓库外面：${raw}`); continue }
      if (!fs.existsSync(target)) { bad.push(`${f}:${lineNo} 不存在：${raw}`); continue }
      if (anchor === undefined || anchor === '') continue
      if (fs.statSync(target).isDirectory() || !target.endsWith('.md')) continue
      let a
      try { a = decodeURIComponent(anchor).toLowerCase() } catch { bad.push(`${f}:${lineNo} 编码不对：${raw}`); continue }
      if (!anchorsOf(target).has(a)) bad.push(`${f}:${lineNo} 锚点没有：${raw}`)
    }
  }
}
console.log(`查了 ${files.length} 个文件、${count} 个链接，坏的 ${bad.length} 个`)
for (const b of bad) console.log('  ' + b)
process.exit(bad.length ? 1 : 0)
