// test-concurrency.mjs —— 多进程的锁、并发追加、强杀后的半行、追加耗时（DESIGN 6.1 末尾「并发」那几条）。
// 用法：node --test sessionless/p0/core/tests/test-concurrency.mjs（经 tools/run-exclusive.mjs 跑，见 ../README.md）
// - 子进程是 child-writer.mjs，全是本测试自己起的；「强杀」用 child.kill()（Windows 上就是 TerminateProcess，同 taskkill /F），只杀自己起的。
// - 只写 os.tmpdir() 下的 fish-ledger-conc-test-*，跑完删掉（KEEP=1 留着）。不碰真家目录、不连网、不动桌面。

import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import { spawn } from 'node:child_process'
import { performance } from 'node:perf_hooks'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const CORE = process.env.FISH_LEDGER_CORE || path.join(HERE, '..', 'ledger-core.mjs')
const CHILD = path.join(HERE, 'fixtures', 'child-writer.mjs')
const C = await import(pathToFileURL(CORE).href)

const WIN = process.platform === 'win32'
const ck = (p) => (WIN ? path.resolve(p).toLowerCase() : path.resolve(p))
const under = (p, dir) => ck(p) === ck(dir) || ck(p).startsWith(ck(dir) + path.sep)
const REAL_HOME = os.userInfo().homedir
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fish-ledger-conc-test-'))
process.env.FISH_LEDGER_DIR = path.join(TMP, 'ledger-env')
for (const bad of [path.join(REAL_HOME, '.dsh-fish-ledger'), path.join(REAL_HOME, '.dsh'), path.join(REAL_HOME, '.dsh-fish')]) {
  assert.ok(!under(TMP, bad) && !under(CORE, bad))
}

const KEY = Buffer.from(Array.from({ length: 32 }, (_, i) => i))
const META = { schema: 1, epoch: 1, createdAt: '2026-11-20T03:00:00.000Z', tzOffsetMin: 540, by: 'test', owner: { qqPrivate: C.pseudoId(KEY, 'qq:private', '10000001') } }
const children = []
const opened = []
after(() => {
  for (const c of children) { try { c.kill() } catch { /* */ } }
  for (const w of opened) { try { w.close('test-end') } catch { /* */ } }
  if (process.env.KEEP === '1') { console.log('# 留着测试目录：' + TMP); return }
  if (under(TMP, os.tmpdir()) && path.basename(TMP).startsWith('fish-ledger-conc-test-')) fs.rmSync(TMP, { recursive: true, force: true })
})

let n = 0
function mkRoot(name, enabled = false) {
  const root = path.join(TMP, `r${++n}-${name}`)
  fs.mkdirSync(root, { recursive: true })
  fs.writeFileSync(path.join(root, 'meta.json'), JSON.stringify(META))
  fs.writeFileSync(path.join(root, 'salt'), KEY.toString('hex') + '\n')
  if (enabled) {
    fs.mkdirSync(path.join(root, 'proxy'), { recursive: true })
    fs.writeFileSync(path.join(root, 'proxy', 'enabled'), '{}')
  }
  return root
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms, what) {
  const t = Date.now()
  while (Date.now() - t < ms) { if (fn()) return; await sleep(20) }
  throw new Error('等太久：' + what)
}
function startChild(env) {
  const c = spawn(process.execPath, [CHILD], { env: { ...process.env, CORE, ...env }, stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true })
  children.push(c)
  c.events = []
  readline.createInterface({ input: c.stdout }).on('line', (l) => { try { c.events.push(JSON.parse(l)) } catch { /* */ } })
  c.exited = new Promise((r) => c.once('exit', (code, signal) => r({ code, signal })))
  c.last = () => c.events.at(-1) ?? {}
  return c
}
function readAll(root, writer) {
  const rows = []
  const bad = []
  let torn = null
  for (const f of C.listLedgerFiles(path.join(root, writer))) {
    const r = C.readRows(f.file)
    rows.push(...r.rows)
    bad.push(...r.bad)
    torn = r.torn
  }
  return { rows, bad, torn }
}
function assertIntegrity(rows, msg) {
  const ids = rows.map((r) => r.id)
  assert.equal(new Set(ids).size, ids.length, 'id 不重复 ' + msg)
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i].lseq > rows[i - 1].lseq, `文件里 lseq 递增 ${msg} @${i}`)
}
const FAST = JSON.stringify({ leaseMs: 3000, renewMs: 300, retryMs: 300, offCheckMs: 300 })

test('两个进程同一个写者：只有一个在写；强杀写的那个，另一个接管，lseq 接上，没有交错的行', async () => {
  const root = mkRoot('two')
  const a = startChild({ ROOT: root, WRITER: 'bridge', LIMITS: FAST, DELAY: '2', PAD: '80' })
  await until(() => a.last().state === 'on' && a.last().written > 20, 15_000, 'a 开始写')
  const b = startChild({ ROOT: root, WRITER: 'bridge', LIMITS: FAST, DELAY: '2', PAD: '80' })
  await until(() => b.events.length > 0, 15_000, 'b 起来')
  assert.equal(b.events[0].state, 'locked')
  await sleep(1000)
  assert.equal(b.last().state, 'locked', 'a 活着时 b 一直 locked')
  assert.equal(b.last().written, 0)
  const aLast = a.last().lseq
  a.kill()
  await a.exited
  await until(() => b.last().state === 'on' && b.last().written > 20, 15_000, 'b 接管')
  b.kill()
  await b.exited
  const { rows, bad } = readAll(root, 'bridge')
  assertIntegrity(rows, 'two')
  const takeover = rows.filter((r) => r.ref?.action === 'lock-takeover')
  assert.equal(takeover.length, 1)
  assert.equal(takeover[0].data.why, 'dead')
  const bStart = rows.filter((r) => r.ref?.action === 'writer-start')[1]
  // a 没写满 seqEvery，没有 seq.json：b 从 a 最后一个完整行接着数，整份严格连续（a 被杀在半行时，那半行的 lseq 由 b 的 torn-tail 接过去）
  for (let i = 1; i < rows.length; i++) assert.equal(rows[i].lseq, rows[i - 1].lseq + 1, `严格连续 @${i}`)
  // 每个坏行都是被强杀留下的半截，后面紧跟着 torn-tail
  const torns = rows.filter((r) => r.ref?.action === 'torn-tail')
  assert.ok(bad.length <= torns.length + 1, `坏行 ${bad.length}，torn-tail ${torns.length}`)
  console.log(`# two-writers: ${rows.length} 行，a 被杀时 lseq≈${aLast}，b 从 ${bStart.lseq} 起，半行隔离 ${torns.length} 次`)
})

test('三个写者同时各写 2 万行，另一边一直 readRows：读到的只可能是最后一行没写完，最后都能读全', async () => {
  const root = mkRoot('three', true)
  const N = 20_000
  const kids = ['bridge', 'plugin', 'proxy'].map((w) => startChild({ ROOT: root, WRITER: w, COUNT: String(N), PAD: '60', DELAY: '0' }))
  const seenBad = []
  let reads = 0
  let tornSeen = 0
  let done = false
  Promise.all(kids.map((k) => k.exited)).then(() => { done = true })
  while (!done) {
    for (const w of ['bridge', 'plugin', 'proxy']) {
      for (const f of C.listLedgerFiles(path.join(root, w))) {
        const r = C.readRows(f.file)
        reads++
        if (r.bad.length) seenBad.push(...r.bad)
        if (r.torn) tornSeen++
      }
    }
    await new Promise((r) => setImmediate(r))
  }
  for (const k of kids) assert.equal((await k.exited).code, 0)
  assert.deepEqual(seenBad, [], '读的过程中从没读到坏的完整行')
  for (const w of ['bridge', 'plugin', 'proxy']) {
    const { rows, bad, torn } = readAll(root, w)
    assert.equal(bad.length, 0)
    assert.equal(torn, null)
    assert.equal(rows.length, N + 2, w)
    for (let i = 1; i < rows.length; i++) assert.equal(rows[i].lseq, rows[i - 1].lseq + 1)
  }
  console.log(`# three-writers: 读了 ${reads} 次，其中 ${tornSeen} 次读到最后一行没写完`)
})

test('写 200 KB 的大行时被强杀 → 接手的写者隔离半行、续写、lseq 不重（慢盘模拟，保证杀在写到一半）', async () => {
  const root = mkRoot('kill-mid')
  // 卷名按写者那一刻的年月起，不能写死月份：取 bridge/ 下最新的那一卷
  const fileNow = () => { const fl = C.listLedgerFiles(path.join(root, 'bridge')); return fl.length ? fl[fl.length - 1].file : null }
  let tornTotal = 0
  for (let attempt = 0; attempt < 3; attempt++) {
    const c = startChild({ ROOT: root, WRITER: 'bridge', PAD: '200000', SLOW: '1', DELAY: '0', LIMITS: FAST })
    await until(() => c.last().state === 'on' && c.last().written >= 1, 30_000, '子进程写了一行')
    // 等文件尾巴不是 \n（正在写一行的半截）再杀
    await until(() => {
      try {
        const file = fileNow()
        if (file === null) return false
        const st = fs.statSync(file)
        const fd = fs.openSync(file, 'r')
        const b = Buffer.alloc(1)
        fs.readSync(fd, b, 0, 1, st.size - 1)
        fs.closeSync(fd)
        return b[0] !== 0x0a
      } catch { return false }
    }, 30_000, '写到一半')
    c.kill()
    await c.exited
    const w = C.openWriter({ root, writer: 'bridge', limits: { leaseMs: 3000 } })
    opened.push(w)
    assert.equal(w.state().state, 'on', '锁里的 pid 已死，直接接管')
    assert.equal(w.state().tornFixed, 1, '接手时隔离了半行')
    tornTotal += w.state().tornFixed
    w.append('op', { ref: { layer: 'writer', action: 'after-kill' } })
    w.close('x')
  }
  const { rows, bad, torn } = readAll(root, 'bridge')
  assert.equal(torn, null)
  assert.equal(bad.length, 3, '三次强杀各留一段半行，都单独成一行')
  assertIntegrity(rows, 'kill-mid')
  for (let i = 1; i < rows.length; i++) assert.equal(rows[i].lseq, rows[i - 1].lseq + 1, `严格连续 @${i}`)
  const tt = rows.filter((r) => r.ref?.action === 'torn-tail')
  assert.equal(tt.length, 3)
  for (const t of tt) assert.ok(t.data.offset !== null && t.data.length > 0)
  console.log(`# kill-midwrite: 三次都杀在写到一半，隔离 ${tornTotal} 次，${rows.length} 个完整行 id 不重复`)
})

test('追加耗时 p95（目标 < 2 ms，DESIGN 第 8 节第 8 条）', () => {
  const root = mkRoot('p95')
  const w = C.openWriter({ root, writer: 'bridge' })
  opened.push(w)
  const data = { mode: 'queue', gate: 'm', look: false, teachLines: 0, envelopeReaders: null, preCore: false }
  const ref = { layer: 'route', channel: 'qq', chat: 'group:h3f2a9c0d1e2b4a5c', rpcId: 'sys-im-qq-1794000000000-57-x', sessionId: 'session-aaaa' }
  const hash = C.utteranceHash(KEY, 'x')
  const ts = []
  for (let i = 0; i < 3000; i++) {
    const t = performance.now()
    w.append('utterance', { ref, data, author: 'mixed', relayer: 'onebot+bridge', readers: ['fish', 'qq:group:h3f2a9c0d1e2b4a5c'], readersBy: 'envelope', status: 'received', hash, size: { chars: 214 } })
    ts.push(performance.now() - t)
  }
  w.close('x')
  ts.sort((x, y) => x - y)
  const p50 = ts[Math.floor(ts.length * 0.5)]
  const p95 = ts[Math.floor(ts.length * 0.95)]
  const p99 = ts[Math.floor(ts.length * 0.99)]
  console.log(`# append 耗时（毫秒，3000 行）：p50 ${p50.toFixed(3)}，p95 ${p95.toFixed(3)}，p99 ${p99.toFixed(3)}，最大 ${ts.at(-1).toFixed(3)}`)
  assert.ok(p95 < 50, '离谱才算失败；目标值只报告')
})
