#!/usr/bin/env node
// 跑分的入口，用法见 README.md。只用编的数据，只连本机，自己开一个临时的家，跑完删掉。
import { fork } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { compare, compareTable, makeReport, table, validate, verdict } from './lib.mjs'

const HERE = import.meta.dirname
const BASELINE = join(HERE, 'baseline.json')
/** 一个区一个进程；后面是它管的 id 的开头 */
const AREAS = {
  store: ['store'],
  ledger: ['ledger'],
  bridge: ['bridge'],
  plugins: ['reldate', 'telegram', 'skills', 'recorder'],
  memory: ['plinth', 'recall'],
}

const fail = (why) => { console.error(why); process.exit(2) }

function options() {
  let values
  try {
    ({ values } = parseArgs({ options: {
      json: { type: 'string' }, compare: { type: 'string' }, 'write-baseline': { type: 'boolean' }, only: { type: 'string', default: '' },
      smoke: { type: 'boolean' }, full: { type: 'boolean' }, 'strict-speed': { type: 'boolean' }, 'dsh-fish': { type: 'string' },
    } }))
  } catch (e) { fail(`${e.message}\n用法见 evals/speed/README.md`) }
  if (values.smoke && values.full) fail('--smoke 和 --full 只能选一个')
  // 残缺的基线以后拿来比，会有一堆条目悄悄没比到
  if (values['write-baseline'] && (values.only || values.smoke)) fail('基线要整份、用平常的大小跑，别带 --only 或 --smoke')
  if (values.json && !existsSync(dirname(resolve(values.json)))) fail(`要存到的目录不在：${dirname(resolve(values.json))}`)
  return { ...values, mode: values.smoke ? 'smoke' : values.full ? 'full' : 'default' }
}

/** 外面的环境变量只带这几个进去：DSH_FISH_HOME 这类指着真的家，一个都不能漏进去 */
const KEEP = new Set(['PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'NODE_OPTIONS', 'OFFLINE_GUARD_LOG', 'NETGUARD_LOG'])
function sandboxEnv(tmp) {
  const home = join(tmp, 'home')
  mkdirSync(home)
  return {
    ...Object.fromEntries(Object.entries(process.env).filter(([k]) => KEEP.has(k.toUpperCase()))),
    TZ: 'Asia/Tokyo', TMPDIR: tmp, TEMP: tmp, TMP: tmp, FISH_SPEED_TMP: tmp,
    HOME: home, USERPROFILE: home, LOCALAPPDATA: home, APPDATA: home,
    DSH_HOME: join(home, 'dsh'), DSH_FISH_HOME: join(home, 'dsh-fish'), DSH_MEME_HOME: join(home, 'dsh-meme'),
  }
}

let child
let stopped = false
const runArea = (area, opts, env) => new Promise((done, broke) => {
  let results
  child = fork(join(HERE, 'child.mjs'), [JSON.stringify({ area, ...opts })], { env, execArgv: ['--no-warnings'], stdio: ['ignore', 'ignore', 'inherit', 'ipc'] })
  child.on('message', (r) => { results = r })
  child.on('error', broke)
  child.on('exit', (code, signal) => (code === 0 && results ? done(results) : broke(new Error(`${area} 这一区没跑完（${signal ?? code}）`))))
})

const opts = options()
let base
if (opts.compare) {
  try { base = JSON.parse(readFileSync(opts.compare, 'utf8')) } catch (e) { fail(`要比的那份读不了：${e.message}`) }
  const bad = validate(base)
  if (bad.length > 0) fail(`要比的那份不对：${bad.join('；')}`)
}

// 按 Ctrl+C 或被人停掉：先停子进程，这边接着走完，把临时目录删掉
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => { stopped = true; child?.kill() })
const results = []
const tmp = mkdtempSync(join(tmpdir(), 'fish-speed-'))
try {
  const env = sandboxEnv(tmp)
  for (const [area, prefixes] of Object.entries(AREAS)) {
    if (stopped) throw new Error('中途停了')
    if (!prefixes.some((p) => `${p}.`.startsWith(opts.only) || opts.only.startsWith(`${p}.`))) continue
    const t0 = performance.now()
    results.push(...await runArea(area, { mode: opts.mode, only: opts.only, dshFish: opts['dsh-fish'] }, env))
    console.error(`${area} 跑完，${((performance.now() - t0) / 1000).toFixed(1)} 秒`)
  }
} catch (e) {
  console.error(e.message)
  process.exitCode = 2
} finally {
  // Windows 上刚退的进程可能还占着库，多试几次
  rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
}
if (process.exitCode === 2) process.exit()
if (results.length === 0) fail(`没有一条跑到。--only 认的开头：${Object.values(AREAS).flat().join('、')}${opts['dsh-fish'] ? '' : '（recall 还要给 --dsh-fish）'}`)

const report = makeReport(results, { repo: 'fish-sessionless', cwd: HERE, mode: opts.mode })
const bad = validate(report)
if (bad.length > 0) fail(`结果的样子不对：${bad.join('；')}`)
console.log(`\n${table(results)}`)

const save = (file) => { writeFileSync(file, JSON.stringify(report, null, 1) + '\n'); console.error(`存到 ${file}`) }
if (opts.json) save(opts.json)

let diff
if (base) {
  // 只跑了一部分，就只和那一部分比
  diff = compare({ ...base, results: base.results.filter((r) => r.id.startsWith(opts.only)) }, report)
  console.log(compareTable(diff, base))
}
if (opts['write-baseline']) save(BASELINE)
const { wrong, slow } = verdict(report, diff, opts['strict-speed'])
if (slow.length > 0) console.log(`\n留意（不算失败）：${slow.join('、')}`)
if (wrong.length > 0) { console.log(`\n不行：${wrong.join('、')}`); process.exitCode = 1 }
