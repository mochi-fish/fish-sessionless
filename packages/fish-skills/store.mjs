// 草稿和点过头的技能都在这里读写。
// 点头认的是内容：点的时候整份抄进 approved.json，以后只用抄下来的，草稿和脚本副本再怎么改都不算。

import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
/** 跑脚本、开文件夹、git 自己留下的，不算技能的一部分 */
const SKIP = new Set(['.git', '__pycache__', '.DS_Store', 'Thumbs.db', 'desktop.ini'])
const LIMIT = 200_000

/** 一份技能就是 [[相对路径, 文字], …]，按路径排好 */
export const hashOf = files => createHash('sha256').update(JSON.stringify(files)).digest('hex')

function readText(path, name) {
  const bytes = readFileSync(path)
  if (bytes.length > LIMIT) throw new Error(`「${name}」太大。`)
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    if (!text.includes('\0')) return text
  } catch { /* 下面一起说 */ }
  throw new Error(`「${name}」不是 UTF-8 文字。页面上看不了的不收。`)
}

/** 读一个技能文件夹。有页面上看不全的东西（链接、不是文字的、太大的）就抛 */
export function readFolder(dir, skip = SKIP) {
  const files = []
  const walk = at => {
    for (const e of readdirSync(join(dir, at), { withFileTypes: true })) {
      if (skip.has(e.name)) continue
      const path = at ? at + '/' + e.name : e.name
      if (e.isDirectory()) walk(path)
      else if (e.isFile()) files.push([path, readText(join(dir, path), path)])
      else throw new Error(`「${path}」是链接，只收普通文件。`)
      if (files.length > 50 || files.reduce((n, [, text]) => n + text.length, 0) > LIMIT) throw new Error('东西太多。一个技能最多 50 个文件、20 万字。')
    }
  }
  walk('')
  return files.sort(([a], [b]) => a < b ? -1 : 1)
}

/** 技能不一定在自己的文件夹里：DSH 也认直接放着的 .md */
export const readSkill = path => basename(path) === 'SKILL.md' ? readFolder(dirname(path)) : [['SKILL.md', readText(path, basename(path))]]

/** 开头 --- 框里的 description，和下面的正文 */
export function parse(files) {
  const text = files.find(([path]) => path === 'SKILL.md')?.[1].replace(/^\uFEFF/, '').replaceAll('\r\n', '\n')
  if (text === undefined) throw new Error('缺 SKILL.md。')
  const [, head = '', body = ''] = /^---[ \t]*\n([^]*?)\n---[ \t]*(?:\n([^]*))?$/.exec(text) ?? []
  const [, raw = ''] = /^description:[ \t]*(.*(?:\n[ \t]+.*)*)/m.exec(head) ?? []
  const description = raw.replace(/^[>|][+-]?(?=\n)/, '').replace(/\s+/g, ' ').trim().replace(/^(["'])(.*)\1$/, '$2')
  if (!description) throw new Error('SKILL.md 开头要有 --- 框起来的 description，写一句话。')
  if (!body.trim()) throw new Error('SKILL.md 里没写步骤。')
  return { description, content: body.trim() }
}

function write(dir, files) {
  for (const [path, text] of files) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
}

const digests = new Map()
/** 一个文件的校验值。没动过的不重读 */
function digest(path, { size, mtimeMs, ctimeMs, ino }) {
  const stamp = [size, mtimeMs, ctimeMs, ino].join()
  const was = digests.get(path)
  if (was?.stamp === stamp) return was.sum
  const sum = createHash('sha256').update(readFileSync(path)).digest('hex')
  digests.set(path, { stamp, sum })
  return sum
}

/** 整个技能的校验值，只用来认「还是不是原来那份」。所以图片、大文件、链接指着的都算进去，不挑 */
function fingerprint(path) {
  const rows = []
  const been = new Set()
  const add = (at, as) => {
    const s = statSync(at, { throwIfNoEntry: false })
    if (s?.isDirectory()) {
      const real = realpathSync(at)
      if (been.has(real)) return // 链接绕回来了
      been.add(real)
      for (const n of readdirSync(at).sort()) if (!SKIP.has(n)) add(join(at, n), as + '/' + n)
    } else rows.push([as, s?.isFile() ? digest(at, s) : 'none'])
    if (rows.length > 5000) throw new Error('文件太多。')
  }
  add(path, '')
  return hashOf(rows)
}
/** 认一个技能：[名字, 校验值]。at 是它的文件夹，或者直接放着的 .md。DSH 报上来的是链接走到底的路径，所以这里也走到底再算 */
function mark(at) {
  const real = realpathSync(at)
  return [basename(real), fingerprint(real)]
}

/** 这几个技能文件夹里现在有的：[[名字, 校验值], …]。读不了的不记，以后要点头 */
function survey(dirs) {
  const rows = []
  for (const dir of dirs) {
    let names = []
    try { names = readdirSync(dir) } catch { /* 还没有这个文件夹 */ }
    for (const n of names) {
      const at = join(dir, n)
      try { if (statSync(at).isDirectory() ? statSync(join(at, 'SKILL.md')).isFile() : n.endsWith('.md')) rows.push(mark(at)) } catch { /* 不是技能，或者读不了 */ }
    }
  }
  return rows
}

function readOr(path) {
  try { return readFileSync(path) } catch (err) { if (err.code !== 'ENOENT') throw err }
}

/** drafts：她写草稿的地方。book：点头的记录。copies：点过头的摆一份在这儿，脚本从这里跑。personal：个人的技能文件夹，头一回启动时把里面有的记下来 */
export function openStore({ drafts, book, copies, personal = [] }) {
  const first = !existsSync(book) && !existsSync(copies)
  mkdirSync(book, { recursive: true })
  const [file, keyFile, beforeFile] = [join(book, 'approved.json'), join(book, 'key'), join(book, 'before.json')]
  let key = readOr(keyFile)
  if (!key?.length) writeFileSync(keyFile, key = randomBytes(32), { mode: 0o600 })
  // 光改 approved.json 不算点头
  const sign = rows => createHmac('sha256', key).update(JSON.stringify(rows)).digest()

  // 她的家在哪，要等 dsh-fish 也登记进宿主才准，所以可以给一个现查的
  const at = () => typeof drafts === 'function' ? drafts() : drafts

  let skills = new Map()
  let broken = false
  const saved = readOr(file)
  if (saved) {
    try {
      const { rows, mac } = JSON.parse(saved)
      if (!timingSafeEqual(Buffer.from(mac, 'hex'), sign(rows))) throw new Error()
      skills = new Map(rows)
    } catch {
      broken = true
      renameSync(file, join(book, 'approved.bad.json'))
    }
  }
  function put(path, rows, signed) {
    writeFileSync(path + '.tmp', JSON.stringify({ rows, mac: sign(signed).toString('hex') }))
    renameSync(path + '.tmp', path)
  }
  function save(next) {
    const rows = [...next]
    put(file, rows, rows)
    skills = next
  }

  // 装这个插件之前就有的个人技能。只在头一回启动时记；以后内容变了、新冒出来的，都对不上
  if (first) {
    const rows = survey(personal)
    put(beforeFile, rows, { before: rows })
  }
  let before = new Set()
  let list = 'none' // 从 0.1.0 升上来的没有这份名单
  const kept = readOr(beforeFile)
  if (kept) {
    try {
      const { rows, mac } = JSON.parse(kept)
      if (!timingSafeEqual(Buffer.from(mac, 'hex'), sign({ before: rows }))) throw new Error()
      before = new Set(rows.map(row => row.join('\0')))
      list = 'ok'
    } catch { list = 'bad' }
  }

  /** 点头和停用都保证草稿那边有一份，以后要改、想再启用，都从那儿来 */
  function keepDraft(name, files) {
    const dir = join(at(), name)
    if (!existsSync(dir)) write(dir, files)
  }

  return {
    /** 启动时发现记录对不上，全部停了 */
    broken,
    /** 原来就有的那份名单：ok 有；none 没记过；bad 被改过，不算数了 */
    list,
    /** DSH 找到的这个技能，是不是装这个插件之前就有的，而且一个字没变 */
    known({ path, resourceBase }) {
      if (!before.size || !path) return false
      try {
        // resourceBase 是它自己的文件夹；直接放着的 .md 没有自己的，写的是外面那个技能文件夹
        const base = resourceBase?.path && realpathSync(resourceBase.path)
        const loose = !base || personal.some(dir => existsSync(dir) && realpathSync(dir) === base)
        return before.has(mark(loose ? path : base).join('\0'))
      } catch { return false }
    },
    has: name => skills.has(name),
    /** 点过头的：[{ name, at, files, description, content }] */
    approved: () => [...skills].map(([name, s]) => ({ name, ...s, ...parse(s.files) })),
    /** 她写的草稿：[{ name, files } 或 { name, problem }] */
    drafts() {
      const dir = at()
      let names = []
      try { names = readdirSync(dir).filter(n => !SKIP.has(n)) } catch (err) { if (err.code !== 'ENOENT') throw err }
      return names.map(name => {
        try {
          if (!NAME.test(name)) throw new Error('名字只能用小写英文、数字和短横线。')
          const files = readFolder(join(dir, name))
          parse(files)
          // 点过头的要是去跑草稿里的脚本，草稿一改就跟着变了
          if (files.some(([, text]) => /skill-drafts/i.test(text))) throw new Error('里面写了草稿文件夹的路径。改成相对路径，比如 scripts/a.mjs。')
          return { name, files }
        } catch (err) { return { name, problem: err.code === 'ENOTDIR' ? '要放在自己的文件夹里：' + name.replace(/\.md$/, '') + '/SKILL.md。' : err.message } }
      })
    },
    approve(name, files) {
      parse(files)
      keepDraft(name, files)
      save(new Map(skills).set(name, { at: Date.now(), files }))
    },
    stop(name) {
      const was = skills.get(name)
      if (!was) return
      keepDraft(name, was.files)
      const next = new Map(skills)
      next.delete(name)
      save(next)
    },
    /** 点过头的那份放在哪儿，脚本从这里跑。和点过头的不一样就先换回来 */
    copy(name) {
      const { files } = skills.get(name)
      const dir = join(copies, name)
      // 这里一个多余的文件都不许有：比如 __pycache__ 里的，Python 会拿来当脚本跑
      try { if (hashOf(readFolder(dir, new Set())) === hashOf(files)) return dir } catch { /* 还没有，或者被改得读不了 */ }
      try { rmSync(dir, { recursive: true, force: true }) } catch {
        // Windows 上有程序拿它当工作目录时，文件夹删不掉，只清里面的文件
        for (const e of readdirSync(dir, { recursive: true, withFileTypes: true })) if (!e.isDirectory()) rmSync(join(e.parentPath, e.name))
      }
      write(dir, files)
      return dir
    },
  }
}
