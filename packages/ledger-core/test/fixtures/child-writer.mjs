// child-writer.mjs —— test-concurrency.mjs 起的子进程：开一个写者，一直写（或写满 COUNT 行），每一步都 tick。
// 环境变量：CORE（核心路径）、ROOT、WRITER、COUNT（0 = 一直写到被杀）、PAD（每行填充的字节数）、DELAY（毫秒，0 = setImmediate）、
//           LIMITS（JSON）、SLOW=1（往账本文件写时每 4 KiB 停 5 毫秒，模拟慢盘，好让测试在写到一半时杀掉它）。
// 只写 ROOT 下面；stdout 每 100 毫秒报一行 JSON 状态（只有计数）。
import { pathToFileURL } from 'node:url'
import fs from 'node:fs'

const C = await import(pathToFileURL(process.env.CORE).href)

if (process.env.SLOW === '1') {
  const fds = new Map()
  const F = { ...fs }
  F.openSync = (p, ...a) => { const fd = fs.openSync(p, ...a); fds.set(fd, String(p)); return fd }
  F.closeSync = (fd) => { fds.delete(fd); return fs.closeSync(fd) }
  F.writeSync = (fd, buf, ...rest) => {
    if (!/ledger-.*\.jsonl$/.test(fds.get(fd) ?? '') || !Buffer.isBuffer(buf) || rest.length > 0) return fs.writeSync(fd, buf, ...rest)
    let off = 0
    while (off < buf.length) {
      const n = fs.writeSync(fd, buf, off, Math.min(4096, buf.length - off))
      off += n
      const until = Date.now() + 5
      while (Date.now() < until) { /* 慢盘 */ }
    }
    return off
  }
  process.env.FISH_LEDGER_TEST = '1'
  globalThis[C.SYM.test] = { fs: F }
}

const limits = JSON.parse(process.env.LIMITS || '{}')
const w = C.openWriter({ root: process.env.ROOT, writer: process.env.WRITER, limits, version: 'child' })
const count = Number(process.env.COUNT || 0)
const delay = Number(process.env.DELAY || 0)
const pad = 'c'.repeat(Number(process.env.PAD || 50))
const say = (o) => process.stdout.write(JSON.stringify(o) + '\n')
const brief = () => { const s = w.state(); return { state: s.state, reason: s.reason, lseq: s.lseq, written: s.written, tornFixed: s.tornFixed, lockTakeovers: s.lockTakeovers } }
say({ ev: 'open', pid: process.pid, ...brief() })
let i = 0
let lastSay = 0
const step = () => {
  w.tick()
  const on = w.state().state === 'on'
  if (on) { w.append('op', { ref: { layer: 'writer', action: 'child' }, data: { i, pad } }); i++ }
  if (Date.now() - lastSay > 100) { lastSay = Date.now(); say({ ev: 'tick', i, ...brief() }) }
  if (count > 0 && i >= count) {
    w.close('done')
    say({ ev: 'done', i, ...brief() })
    process.exit(0)
  }
  if (!on) setTimeout(step, 20)
  else if (delay > 0) setTimeout(step, delay)
  else setImmediate(step)
}
step()
