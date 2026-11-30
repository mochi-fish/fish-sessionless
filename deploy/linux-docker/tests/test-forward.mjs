#!/usr/bin/env node
// test-forward.mjs [<fish-forward.mjs 的路径>] —— 在本机真起一个转发（只听 127.0.0.1），后面接一个回声服务：
//   放行的来源能连通、字节原样来回；不在 allowFrom 里的来源立刻被断；目标连不上时客户端被断、转发不崩；配置写错就退 2。
// 不连外网、不需要 root。打印 PASS / FAIL，最后一行 FORWARD <过>/<总> FAILED=<n>；有不过的退 1。
import net from 'node:net'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const F = process.argv[2] || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'image', 'bin', 'fish-forward.mjs')
let n = 0
let bad = 0
const ok = (c, what, d = '') => { n++; if (!c) bad++; console.log(`${c ? 'PASS' : 'FAIL'} ${what}${d ? ' — ' + d : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)))
const freePort = async () => { const t = net.createServer(); const p = await listen(t); await new Promise((r) => t.close(r)); return p }

const echo = net.createServer((c) => { c.on('error', () => {}); c.pipe(c) })
const echoPort = await listen(echo)
const deadPort = await freePort()
const pOk = await freePort()
const pDeny = await freePort()
const pDead = await freePort()
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fish-fwd-'))
const cfg = path.join(TMP, 'forward.json')
fs.writeFileSync(cfg, JSON.stringify({
  routes: [
    { name: 'ok', listen: { host: '127.0.0.1', port: pOk }, target: { host: '127.0.0.1', port: echoPort }, allowFrom: ['127.0.0.1'] },
    { name: 'deny', listen: { host: '127.0.0.1', port: pDeny }, target: { host: '127.0.0.1', port: echoPort }, allowFrom: ['192.0.2.1'] },
    { name: 'dead', listen: { host: '127.0.0.1', port: pDead }, target: { host: '127.0.0.1', port: deadPort }, allowFrom: ['127.0.0.1'] },
  ],
}))

const out = []
const child = spawn(process.execPath, [F, cfg], { stdio: ['ignore', 'pipe', 'pipe'] })
child.stdout.on('data', (d) => out.push(d.toString()))
child.stderr.on('data', (d) => out.push(d.toString()))
let exited = null
child.on('exit', (code, sig) => { exited = code ?? sig ?? 'exit' })

async function connectWhenUp (port) {
  for (let i = 0; i < 50; i++) {
    const r = await new Promise((resolve) => {
      const s = net.connect({ host: '127.0.0.1', port })
      s.once('connect', () => resolve(s))
      s.once('error', () => resolve(null))
    })
    if (r) return r
    await sleep(100)
  }
  return null
}
function talk (s, text, ms = 2000) {
  return new Promise((resolve) => {
    let buf = ''
    const t = setTimeout(() => { s.destroy(); resolve({ buf, end: 'timeout' }) }, ms)
    s.on('data', (d) => { buf += d.toString(); if (buf.length >= text.length) { clearTimeout(t); s.destroy(); resolve({ buf, end: 'data' }) } })
    s.on('close', () => { clearTimeout(t); resolve({ buf, end: 'closed' }) })
    s.on('error', () => {})
    if (text) s.write(text)
  })
}

{
  const s = await connectWhenUp(pOk)
  ok(s !== null, '转发起来了，放行的路线连得上')
  if (s) {
    const msg = 'hello-' + 'x'.repeat(5000)
    const r = await talk(s, msg)
    ok(r.buf === msg, '字节原样来回（回声服务）', `${r.buf.length}/${msg.length}`)
  }
}
{
  const s = await connectWhenUp(pDeny)
  const r = s ? await talk(s, 'ping', 2000) : { buf: '', end: 'refused' }
  ok(r.buf === '' && r.end !== 'timeout', '不在 allowFrom 里的来源：连上就被断，一个字节都不转', r.end)
}
{
  const s = await connectWhenUp(pDead)
  const r = s ? await talk(s, 'ping', 4000) : { buf: '', end: 'refused' }
  ok(r.buf === '' && r.end === 'closed', '目标连不上：客户端被断', r.end)
}
{
  const s = await connectWhenUp(pOk)
  const r = s ? await talk(s, 'again') : { buf: '' }
  ok(r.buf === 'again' && exited === null, '出过错以后转发还活着')
}
const logText = out.join('')
ok(/"deny":"deny"/.test(logText), '日志记了拒绝（只记路线名和来源地址）')
ok(/"upstreamError":"dead"/.test(logText), '日志记了上游出错')
ok(!/hello-|again|ping/.test(logText), '日志里没有转过的内容')
child.kill('SIGTERM')
for (let i = 0; i < 30 && exited === null; i++) await sleep(100)
ok(exited !== null, '收到 TERM 退出')

// 配置写错：退 2
for (const [what, c] of [
  ['没有 routes', {}],
  ['allowFrom 空', { routes: [{ name: 'a', listen: { host: '127.0.0.1', port: 1 }, target: { host: '127.0.0.1', port: 2 }, allowFrom: [] }] }],
  ['allowFrom 写段', { routes: [{ name: 'a', listen: { host: '127.0.0.1', port: 1 }, target: { host: '127.0.0.1', port: 2 }, allowFrom: ['0.0.0.0/0'] }] }],
  ['同一个口用两次', { routes: [1, 2].map((i) => ({ name: 'a' + i, listen: { host: '127.0.0.1', port: 9 }, target: { host: '127.0.0.1', port: 2 }, allowFrom: ['127.0.0.1'] })) }],
  ['目标主机名带怪字', { routes: [{ name: 'a', listen: { host: '127.0.0.1', port: 1 }, target: { host: 'a b', port: 2 }, allowFrom: ['127.0.0.1'] }] }],
]) {
  fs.writeFileSync(cfg, JSON.stringify(c))
  const r = spawnSync(process.execPath, [F, cfg], { encoding: 'utf8', timeout: 5000 })
  ok(r.status === 2, `配置拒：${what}`, `退 ${r.status}`)
}

echo.close()
try { fs.rmSync(TMP, { recursive: true, force: true }) } catch {}
console.log(`FORWARD ${n - bad}/${n} FAILED=${bad}`)
process.exit(bad ? 1 : 0)
