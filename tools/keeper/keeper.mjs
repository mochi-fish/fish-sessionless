#!/usr/bin/env node
// 桌面版的维护工具：看现在跑的是哪个版本；取备份、核对、还原到新目录、送一份到另一台机器。只读原数据，不碰正在跑的 DSH。
// 用法和配置见 README.md。
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { copyFile, link, mkdir, open, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, matchesGlob, relative, resolve, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { sha256 } from './fingerprint.mjs'
import { compare, dropped, makeLock } from './status.mjs'

const NAME = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/
const MANIFEST = 'manifest.json'
const slash = p => p.split(sep).join('/')
const expand = p => resolve(p.replace(/^~(?=$|[\\/])/, homedir()))
const inside = (child, parent) => {
  const r = relative(parent, child)
  return r === '' || (!isAbsolute(r) && r.split(sep)[0] !== '..')
}
const matches = (path, globs) => globs.some(g => matchesGlob(path, g))

export function loadConfig(file) {
  const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  if (raw.schema !== 1) throw new Error('配置的 schema 要写 1')
  if (!raw.dest || !Array.isArray(raw.sources) || raw.sources.length === 0) throw new Error('配置里要有 dest 和 sources')
  const dest = expand(raw.dest)
  const seen = new Set()
  const sources = raw.sources.map(s => {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(s.name ?? '')) throw new Error(`来源名只能用小写字母、数字和连字符：${s.name}`)
    if (seen.has(s.name)) throw new Error(`来源名重复：${s.name}`)
    seen.add(s.name)
    const path = expand(s.path)
    if (inside(dest, path) || inside(path, dest)) throw new Error(`备份目录和来源不能互相包含：${s.name}`)
    return { name: s.name, path, exclude: s.exclude ?? [], secrets: s.secrets ?? [], optional: s.optional === true }
  })
  const beats = (raw.beats ?? []).map(b => {
    if (!b.name || !b.path) throw new Error('beats 里每一条要有 name 和 path')
    return { name: b.name, path: expand(b.path), minutes: b.minutes ?? 10 }
  })
  return { dest, sources, beats, notify: raw.notify, keep: { daily: 7, weekly: 4, monthly: 6, ...raw.keep }, send: raw.send, running: expand(raw.running ?? '~/.dsh/keeper/running.json'), lock: raw.lock && expand(raw.lock) }
}

const readIf = file => file && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined

/** 验收：该跑的都在跑吗，该写的都在写吗，备份停了没有 */
export async function inspect(config) {
  const running = readIf(config.running)
  const beats = await Promise.all(config.beats.map(async b => ({ ...b, at: (await stat(b.path).catch(() => undefined))?.mtimeMs })))
  return { running, ...await compare({ running, lock: readIf(config.lock), backup: readIf(join(config.dest, 'status.json')), beats }) }
}

/** 有问题时叫人：跑配置里的那条命令，问题从标准输入给它 */
export async function notify(config, problems) {
  if (!config.notify?.length) return
  const [cmd, ...args] = config.notify
  await new Promise((ok, fail) => {
    const p = spawn(cmd, args, { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true })
    p.on('error', fail)
    p.on('close', code => code ? fail(new Error(`提醒的命令退出码 ${code}`)) : ok())
    p.stdin.on('error', () => {})
    p.stdin.end(problems.join('\n'))
  })
}

async function* walk(root, exclude, dir = root) {
  for (const e of (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name < b.name ? -1 : 1)) {
    const full = join(dir, e.name)
    const rel = slash(relative(root, full))
    if (matches(rel, exclude)) continue
    if (e.isDirectory()) yield* walk(root, exclude, full)
    else yield { full, rel, file: e.isFile() }
  }
}

async function isSqlite(file) {
  const h = await open(file, 'r')
  try {
    const { buffer, bytesRead } = await h.read(Buffer.alloc(16), 0, 16, 0)
    return bytesRead === 16 && buffer.toString('latin1') === 'SQLite format 3\0'
  } finally { await h.close() }
}

let sqlite
async function loadSqlite() {
  sqlite ??= await import('node:sqlite')
  if (!sqlite.backup) throw new Error(`这个 Node（${process.version}）没有 SQLite 的备份功能，要 22.16 以上`)
  return sqlite
}

/** 用 SQLite 自己的备份接口取一份完整的，别的程序正在写也行；一次取完，不会因为有新写入而反复重来 */
async function copySqlite(from, to) {
  const { DatabaseSync, backup } = await loadSqlite()
  const db = new DatabaseSync(from, { readOnly: true, timeout: 30000 })
  try { await backup(db, to, { rate: 0x7fffffff }) } finally { db.close() }
  // 副本改成单文件模式，以后只读打开它核对时不会在旁边留下 -wal 和 -shm；程序自己打开时会改回去
  const copy = new DatabaseSync(to)
  try { copy.exec('PRAGMA journal_mode=DELETE') } finally { copy.close() }
}

async function checkSqlite(file) {
  const { DatabaseSync } = await loadSqlite()
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    const rows = db.prepare('PRAGMA integrity_check').all()
    return rows.length === 1 && rows[0].integrity_check === 'ok' ? null : `${rows.length} 处损坏`
  } catch (e) { return e.message } finally { db.close() }
}

/** 普通文件：复制期间变了就重来，三次都在变就留下最后一次，并在清单里注明 */
async function copyPlain(from, to) {
  for (let i = 1; ; i++) {
    const a = await stat(from)
    await copyFile(from, to)
    const b = await stat(from)
    const same = a.size === b.size && a.mtimeMs === b.mtimeMs
    if (same || i === 3) {
      await utimes(to, a.atime, a.mtime)
      return !same
    }
  }
}

const stampOf = d => {
  const p = (n, w = 2) => String(n).padStart(w, '0')
  return `${p(d.getFullYear(), 4)}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}
const dateOf = name => {
  const [, y, m, d, h, mi, s] = NAME.exec(name).map(Number)
  return new Date(y, m - 1, d, h, mi, s)
}

export async function listSnapshots(dest) {
  if (!existsSync(dest)) return []
  return (await readdir(dest)).filter(n => NAME.test(n) && existsSync(join(dest, n, MANIFEST))).sort()
}

const readManifest = snapshot => JSON.parse(readFileSync(join(snapshot, MANIFEST), 'utf8'))

/** 清单里的路径只能落在快照目录里 */
function fileIn(root, entry) {
  const p = resolve(root, entry.path)
  if (!inside(p, root) || p === root) throw new Error(`清单里的路径不对：${entry.path}`)
  return p
}

export async function backupAll(config, { now = new Date(), log = () => {} } = {}) {
  const name = stampOf(now)
  const final = join(config.dest, name)
  const work = join(config.dest, `.partial-${name}`)
  await mkdir(config.dest, { recursive: true })
  if (existsSync(final)) throw new Error(`已经有同名快照：${name}`)
  await mkdir(work)
  const files = []
  const skipped = []
  try {
    for (const s of config.sources) {
      if (!existsSync(s.path)) {
        if (!s.optional) throw new Error(`来源不存在：${s.name}`)
        skipped.push({ source: s.name, reason: '不存在' })
        continue
      }
      const single = (await stat(s.path)).isFile()
      const list = single ? [{ full: s.path, rel: basename(s.path), file: true }] : walk(s.path, s.exclude)
      let count = 0
      for await (const f of list) {
        // 数据库的附属文件已经并进取出来的那一份
        const main = f.full.replace(/-(wal|shm|journal)$/, '')
        if (main !== f.full && existsSync(main) && await isSqlite(main)) continue
        if (!f.file) { skipped.push({ source: s.name, path: f.rel, reason: '链接或特殊文件' }); continue }
        const path = `${s.name}/${f.rel}`
        const to = join(work, path)
        await mkdir(dirname(to), { recursive: true })
        const entry = { path }
        try {
          if (await isSqlite(f.full)) {
            await copySqlite(f.full, to)
            const bad = await checkSqlite(to)
            if (bad) throw new Error(`数据库检查没过：${bad}`)
            entry.sqlite = true
          } else if (await copyPlain(f.full, to)) entry.changing = true
        } catch (e) {
          // 临时文件在列目录之后被删掉是正常的
          if (e.code === 'ENOENT' && !existsSync(f.full)) { skipped.push({ source: s.name, path: f.rel, reason: '备份时已被删除' }); continue }
          throw new Error(`${path}：${e.message}`, { cause: e })
        }
        entry.size = (await stat(to)).size
        entry.sha256 = await sha256(to)
        if (matches(f.rel, s.secrets)) entry.secret = true
        files.push(entry)
        count++
      }
      log(`${s.name}：${count} 个文件`)
    }
    const manifest = {
      schema: 1,
      createdAt: now.toISOString(),
      sources: config.sources.map(s => ({ name: s.name, path: s.path })),
      files,
      skipped,
    }
    await writeFile(join(work, MANIFEST), JSON.stringify(manifest, null, 1))
    await rename(work, final)
  } catch (e) {
    await rm(work, { recursive: true, force: true })
    throw e
  }
  return { name, path: final, files: files.length, bytes: files.reduce((n, f) => n + f.size, 0), skipped }
}

/** 逐个核对校验值，打开每个数据库检查一遍；返回问题列表，空的就是完好 */
export async function verifySnapshot(snapshot) {
  const manifest = readManifest(snapshot)
  const problems = []
  for (const f of manifest.files) {
    const p = fileIn(snapshot, f)
    if (!existsSync(p)) problems.push(`缺文件：${f.path}`)
    else if (await sha256(p) !== f.sha256) problems.push(`内容变了：${f.path}`)
    else if (f.sqlite) {
      const bad = await checkSqlite(p)
      if (bad) problems.push(`数据库坏了：${f.path}（${bad}）`)
    }
  }
  return problems
}

/** 只还原到不存在或空的目录，从不写回原位置 */
export async function restoreSnapshot(snapshot, to, { only } = {}) {
  const manifest = readManifest(snapshot)
  for (const s of manifest.sources) {
    if (inside(to, s.path) || inside(s.path, to)) throw new Error('不能还原到原来的位置，先还原到别处，核对过再换')
  }
  if (existsSync(to) && (await readdir(to)).length > 0) throw new Error('目标目录不是空的')
  const picked = manifest.files.filter(f => !only || f.path.startsWith(`${only}/`))
  if (picked.length === 0) throw new Error(only ? `快照里没有这个来源：${only}` : '快照是空的')
  for (const f of picked) {
    const p = fileIn(to, f)
    await mkdir(dirname(p), { recursive: true })
    await copyFile(fileIn(snapshot, f), p)
    if (await sha256(p) !== f.sha256) throw new Error(`还原出来的内容不对：${f.path}`)
  }
  return picked.length
}

/** 每天、每周、每月各留最新的一份，满数为止；最新的快照总会留下 */
export function toDelete(names, keep) {
  const sorted = [...names].sort().reverse()
  const kept = new Set(sorted.slice(0, 1))
  const week = d => {
    const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
    return Math.floor((t.getTime() / 864e5 + 3) / 7)
  }
  for (const [n, key] of [
    [keep.daily, d => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`],
    [keep.weekly, week],
    [keep.monthly, d => `${d.getFullYear()}-${d.getMonth()}`],
  ]) {
    const seen = new Set()
    for (const name of sorted) {
      const k = key(dateOf(name))
      if (seen.has(k)) continue
      if (seen.size >= n) break
      seen.add(k)
      kept.add(name)
    }
  }
  return sorted.filter(n => !kept.has(n))
}

const quote = s => `'${s.replaceAll("'", `'\\''`)}'`

/**
 * 去掉密钥文件，打成 tar 从 ssh 送过去，对方算的校验值一致才改成正式名字。
 * 送出去的清单里没有密钥文件，所以那一份解开后也能单独核对。
 */
export async function sendSnapshot(snapshot, send, { ssh = ['ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=20', '-o', 'ServerAliveInterval=15'], tar = 'tar' } = {}) {
  if (!send?.host || !send?.dir) throw new Error('配置里没有 send.host 和 send.dir')
  if (send.host.startsWith('-')) throw new Error('send.host 不对')
  const name = basename(snapshot)
  if (!NAME.test(name)) throw new Error(`快照名不对：${name}`)
  const manifest = readManifest(snapshot)
  const files = manifest.files.filter(f => !f.secret)
  const stage = join(dirname(snapshot), `.send-${name}`)
  await mkdir(stage)
  try {
    const root = join(stage, name)
    for (const f of files) {
      const to = fileIn(root, f)
      await mkdir(dirname(to), { recursive: true })
      const from = fileIn(snapshot, f)
      await link(from, to).catch(() => copyFile(from, to))
    }
    await writeFile(join(root, MANIFEST), JSON.stringify({ ...manifest, files, withoutSecrets: manifest.files.length - files.length }, null, 1))

    const target = `${send.dir.replace(/\/+$/, '')}/${name}.tar`
    const run = (command, input) => new Promise((ok, fail) => {
      const p = spawn(ssh[0], [...ssh.slice(1), ...(send.sshOptions ?? []).flatMap(v => ['-o', v]), send.host, command], { stdio: [input ? 'pipe' : 'ignore', 'pipe', 'inherit'], windowsHide: true })
      let out = ''
      p.stdout.setEncoding('utf8').on('data', d => { out += d })
      p.on('error', fail)
      p.on('close', code => code === 0 ? ok(out.trim()) : fail(new Error(`ssh 退出码 ${code}`)))
      if (input) input(p.stdin).catch(fail)
    })
    const hash = createHash('sha256')
    const remote = await run(`umask 077 && mkdir -p ${quote(dirname(target))} && cat > ${quote(`${target}.partial`)} && sha256sum < ${quote(`${target}.partial`)}`, async stdin => {
      const t = spawn(tar, ['-cf', '-', '-C', stage, name], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true })
      const done = new Promise((ok, fail) => {
        t.on('error', fail)
        t.on('close', code => code === 0 ? ok() : fail(new Error(`tar 退出码 ${code}`)))
      })
      await Promise.all([done, pipeline(t.stdout, async function* (src) { for await (const c of src) { hash.update(c); yield c } }, stdin)])
    })
    const want = hash.digest('hex')
    if (remote.split(/\s/)[0] !== want) throw new Error('对方收到的内容和这边不一致')
    // 先换成正式名字，再删旧的：每一步都不会让对方少于一份完好的
    const keep = send.keep ?? 8
    if (!Number.isInteger(keep) || keep < 1) throw new Error('send.keep 要是正整数')
    await run(`cd ${quote(dirname(target))} && mv ${quote(`${name}.tar.partial`)} ${quote(`${name}.tar`)} && ls -1 | grep -E '^[0-9]{8}-[0-9]{6}\\.tar$' | sort -r | tail -n +${keep + 1} | while read -r f; do rm -- "$f"; done`)
    return { target: `${send.host}:${target}`, files: files.length, withoutSecrets: manifest.files.length - files.length, sha256: want }
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}

const HELP = `用法：node keeper.mjs <命令> --config <keeper.json>
  backup [--send]            取一份快照，按 keep 清理旧的；--send 接着送到另一台机器
  list                       列出快照
  verify [快照名]             核对校验值和数据库，默认最新一份
  restore [快照名] --to <目录> [--only <来源名>]   还原到一个空目录，不写回原位置
  status                     验收：现在跑的和清单、磁盘上的文件是否一致，该写的有没有在写，备份有没有停；有问题退出码 1
  lock [--force]             把现在跑着的写成清单；有插件比上次少了就不写，除非加 --force
  send [快照名]               去掉密钥文件，送到 send 里写的机器`

async function main(argv) {
  const { values: o, positionals: [command, given] } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { config: { type: 'string' }, to: { type: 'string' }, only: { type: 'string' }, send: { type: 'boolean' }, force: { type: 'boolean' }, help: { type: 'boolean' } },
  })
  if (o.help || !command) { console.log(HELP); return o.help ? 0 : 2 }
  if (!['backup', 'list', 'verify', 'restore', 'send', 'status', 'lock'].includes(command)) { console.error(HELP); return 2 }
  if (!o.config) throw new Error('要写 --config')
  const config = loadConfig(o.config)
  const mb = n => `${(n / 1e6).toFixed(1)} MB`
  const pick = async () => {
    const names = await listSnapshots(config.dest)
    const name = given ?? names.at(-1)
    if (!names.includes(name)) throw new Error(given ? `没有这份快照：${given}` : '还没有快照')
    return join(config.dest, name)
  }

  if (command === 'status') {
    const { running, problems, notes } = await inspect(config)
    if (running) console.log(`DSH ${running.dsh}，${running.plugins.filter(p => p.state === 'active').length} 条插件在跑，记录于 ${running.recordedAt}`)
    for (const n of notes) console.log(n)
    for (const p of problems) console.log(`✗ ${p}`)
    if (!problems.length) console.log(config.lock && existsSync(config.lock) ? '一致' : '没有发现问题')
    return problems.length ? 1 : 0
  }
  if (command === 'lock') {
    if (!config.lock) throw new Error('配置里没有 lock')
    const running = readIf(config.running)
    if (!running) throw new Error('还没有运行记录')
    const old = readIf(config.lock)
    const lock = makeLock(running, old)
    const gone = dropped(old, lock)
    if (gone.length && !o.force) throw new Error(`这些以前在跑，现在没跑：${gone.join('、')}。没写清单；确实不要了就加 --force`)
    await writeFile(config.lock, JSON.stringify(lock, null, 1) + '\n')
    console.log(`写好清单：DSH ${lock.dsh}，${lock.plugins.length} 个插件`)
    return 0
  }
  if (command === 'list') {
    for (const n of await listSnapshots(config.dest)) {
      const m = readManifest(join(config.dest, n))
      console.log(`${n}  ${m.files.length} 个文件  ${mb(m.files.reduce((s, f) => s + f.size, 0))}`)
    }
    return 0
  }
  if (command === 'verify') {
    const s = await pick()
    const problems = await verifySnapshot(s)
    for (const p of problems) console.log(p)
    console.log(problems.length ? `${basename(s)}：${problems.length} 个问题` : `${basename(s)}：完好`)
    return problems.length ? 1 : 0
  }
  if (command === 'restore') {
    if (!o.to) throw new Error('要写 --to')
    const n = await restoreSnapshot(await pick(), expand(o.to), { only: o.only })
    console.log(`还原了 ${n} 个文件`)
    return 0
  }
  if (command === 'send') {
    const r = await sendSnapshot(await pick(), config.send)
    console.log(`送到 ${r.target}，${r.files} 个文件，留下 ${r.withoutSecrets} 个密钥文件没送`)
    return 0
  }

  // backup：不管成败都留一份 status.json，别的东西靠它提醒
  await mkdir(config.dest, { recursive: true })
  const statusFile = join(config.dest, 'status.json')
  const status = existsSync(statusFile) ? JSON.parse(readFileSync(statusFile, 'utf8')) : {}
  const save = () => writeFile(statusFile, JSON.stringify({ schema: 1, ...status }, null, 1))
  status.lastRun = new Date().toISOString()
  try {
    const r = await backupAll(config, { log: console.log })
    const problems = await verifySnapshot(r.path)
    if (problems.length) throw new Error(`快照核对没过：${problems[0]}`)
    console.log(`${r.name}：${r.files} 个文件，${mb(r.bytes)}，核对完好；跳过 ${r.skipped.length} 个`)
    Object.assign(status, { lastSuccess: new Date().toISOString(), lastSnapshot: r.name })
    for (const n of toDelete(await listSnapshots(config.dest), config.keep)) {
      await rm(join(config.dest, n), { recursive: true })
      console.log(`清掉旧快照 ${n}`)
    }
    if (o.send) {
      const s = await sendSnapshot(r.path, config.send)
      status.lastSent = new Date().toISOString()
      console.log(`送到 ${s.target}，留下 ${s.withoutSecrets} 个密钥文件没送`)
    }
    delete status.lastError
    await save()
    return 0
  } catch (e) {
    status.lastError = e.message
    await save()
    throw e
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code }, e => { console.error(e.message); process.exitCode = 1 })
}
