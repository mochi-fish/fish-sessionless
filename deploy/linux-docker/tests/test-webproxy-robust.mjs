#!/usr/bin/env node
// test-webproxy-robust.mjs [<fish-webproxy.mjs 的路径>] —— 在本进程里真起一个出网代理（只听 127.0.0.1），
// 把它的出口换掉（dns.promises.lookup 把 *.test 答成一个「公网」地址 93.184.215.99，http.request / net.connect 连这个地址时改连本机的假上游），
// 测坏上游和资源上限。不连外网（假上游都在本机）。打印 PASS / FAIL，最后一行 ROBUST <过>/<总> FAILED=<n>；有不过的退 1。约 45 秒。
//   上游回「HTTP/1.1 099 / 000」：502 bad-upstream-status，代理照常；上游回 101（没要升级）：502
//   空连接：node 自己的 headersTimeout 检查会断（每 30 秒查一次）
//   明文 http：客户端走了上游跟着断；一直滴答的上游到 tunnelMaxMs 被断
//   隧道 tunnelMaxMs；maxConns；自家公网地址没问到时 retryS 秒后再问
import net from 'node:net'
import http from 'node:http'
import dns from 'node:dns'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'

const P = process.argv[2] || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'image', 'bin', 'fish-webproxy.mjs')
let n = 0, bad = 0
const ok = (c, what, d = '') => { n++; if (!c) bad++; console.log(`${c ? 'PASS' : 'FAIL'} ${what}${d ? ' — ' + d : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const FAKE_PUB = '93.184.215.99'
const WAN = '93.184.215.77'
const origConnect = net.connect
const origReq = http.request
const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)))

// ---- 假上游（明文 http，按 Host 头决定回什么）
const upEvents = { dripClosedAt: null }
const up = net.createServer((c) => {
  let buf = ''
  c.on('error', () => {})
  c.on('data', (d) => {
    buf += d.toString('latin1')
    if (!buf.includes('\r\n\r\n')) return
    const host = (/\r\nhost:\s*([^\r\n]+)/i.exec(buf) || [])[1] || ''
    buf = ''
    if (host === 'w099.test') c.end('HTTP/1.1 099 Weird\r\nContent-Length: 2\r\n\r\nhi')
    else if (host === 'w000.test') c.end('HTTP/1.1 000 Weird\r\nContent-Length: 2\r\n\r\nhi')
    else if (host === 'w101.test') c.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: x\r\nConnection: Upgrade\r\n\r\n')
    else if (host === 'ok.test') c.end('HTTP/1.1 200 OK\r\nContent-Length: 5\r\nContent-Type: text/plain\r\n\r\nhello')
    else if (host === 'drip.test') {
      c.write('HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\n\r\n')
      const t = setInterval(() => { if (!c.destroyed) c.write('x') }, 300)
      c.on('close', () => { clearInterval(t); upEvents.dripClosedAt = Date.now() })
    } else c.end('HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n')
  })
})
// ---- 假隧道对端（回声）
const tun = net.createServer((c) => { c.on('error', () => {}); c.on('data', (d) => c.write(d)) })
const upPort = await listen(up)
const tunPort = await listen(tun)

// ---- 换掉代理的出口
dns.promises.lookup = async (name) => {
  if (/\.test$/.test(name)) return [{ address: FAKE_PUB, family: 4 }]
  throw Object.assign(new Error('nx'), { code: 'ENOTFOUND' })
}
http.request = (opts, ...rest) => (opts && typeof opts === 'object' && opts.host === FAKE_PUB ? origReq({ ...opts, host: '127.0.0.1', port: upPort }, ...rest) : origReq(opts, ...rest))
net.connect = (...args) => {
  const o = args[0]
  if (o && typeof o === 'object' && o.host === FAKE_PUB) return origConnect({ ...o, host: '127.0.0.1', port: tunPort })
  return origConnect(...args)
}
let wanCalls = 0
dns.promises.Resolver = class { setServers () {} async resolve4 () { wanCalls++; if (wanCalls <= 2) throw Object.assign(new Error('t'), { code: 'ETIMEOUT' }); return [WAN] } }

// ---- 起代理
const free = await (async () => { const t = net.createServer(); const p = await listen(t); await new Promise((r) => t.close(r)); return p })() // 拿一个空口
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wpr-'))
const cfgPath = path.join(TMP, 'webproxy.json')
fs.writeFileSync(cfgPath, JSON.stringify({
  listen: { host: '127.0.0.1', port: free },
  dns: { port: 0 },
  allowFrom: ['127.0.0.1'],
  connectPorts: [80, 443], httpPorts: [80], httpMethods: ['GET', 'HEAD'],
  wanSelf: { enabled: true, everyS: 60, retryS: 1, resolver: '208.67.222.222', name: 'myip.opendns.com' },
  limits: { maxConns: 8, connectTimeoutMs: 2000, idleTimeoutMs: 1500, tunnelMaxMs: 3000, headersTimeoutMs: 1000, maxAddrs: 3 }
}))
const PPORT = JSON.parse(fs.readFileSync(cfgPath, 'utf8')).listen.port
const realWrite = process.stdout.write.bind(process.stdout)
const proxyLog = []
process.stdout.write = (s, ...a) => { if (typeof s === 'string' && s.startsWith('{"at"')) { proxyLog.push(s); return true } return realWrite(s, ...a) }
process.argv = [process.argv[0], '/not-the-proxy-entry', cfgPath] // argv[1] 不是代理本身：import 时不自己起，下面显式调 main
const m = await import(pathToFileURL(P).href)
ok(typeof m.main === 'function', '模块导出 main')
await m.main()
await sleep(300)

// ---- 客户端小工具（走原来的 net.connect）
function rawReq (text, { ms = 6000, keepOpenMs = 0 } = {}) {
  return new Promise((resolve) => {
    const s = origConnect({ host: '127.0.0.1', port: PPORT })
    let buf = ''
    let done = false
    const t0 = Date.now()
    const fin = (r) => { if (done) return; done = true; clearTimeout(t); s.destroy(); resolve({ ...r, buf, ms: Date.now() - t0 }) }
    const t = setTimeout(() => fin({ end: 'timeout' }), ms)
    s.on('connect', () => { if (text) s.write(text) })
    s.on('data', (d) => { buf += d.toString('latin1') })
    s.on('error', (e) => fin({ end: e.code }))
    s.on('close', () => fin({ end: 'closed' }))
    void keepOpenMs
  })
}
const status = (b) => Number((/^HTTP\/1\.[01] (\d{3})/.exec(b) || [])[1] || 0)
const why = (b) => (/\r\nx-fish-proxy:\s*([^\r\n]+)/i.exec(b) || [])[1] || null
const get = (host) => rawReq(`GET http://${host}/ HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`)

// T1 正常
{ const r = await get('ok.test'); ok(status(r.buf) === 200 && r.buf.endsWith('hello'), '正常的上游：200 hello', `${status(r.buf)}`) }
// 坏状态码：502，代理不崩
for (const h of ['w099.test', 'w000.test', 'w101.test']) {
  const r = await get(h)
  ok(status(r.buf) === 502 && why(r.buf) === 'bad-upstream-status', `上游 ${h}：502 bad-upstream-status`, `${status(r.buf)} ${why(r.buf)}`)
  const r2 = await get('ok.test')
  ok(status(r2.buf) === 200, `${h} 之后代理还活着（再来一条 200）`, `${status(r2.buf)}`)
}
// 空连接被断（node 自己的检查）
{ const r = await rawReq('', { ms: 40 * 1000 }); ok(r.end === 'closed' && r.ms >= 1000 && r.ms < 35 * 1000 && /^HTTP\/1\.1 40[08] /.test(r.buf), '连上来什么都不发：node 的 headersTimeout 检查断掉（clientError 回 400；≤ headersTimeout + 30 秒）', `${r.end} ${r.ms}ms ${r.buf.split('\r\n')[0]}`) }
// 客户端走了，上游跟着断
{
  upEvents.dripClosedAt = null
  const s = origConnect({ host: '127.0.0.1', port: PPORT })
  s.on('error', () => {})
  await new Promise((r) => s.on('connect', r))
  s.write('GET http://drip.test/ HTTP/1.1\r\nHost: drip.test\r\n\r\n')
  await new Promise((r) => s.once('data', r))
  await sleep(500)
  const tGone = Date.now()
  s.destroy()
  for (let i = 0; i < 30 && !upEvents.dripClosedAt; i++) await sleep(100)
  ok(upEvents.dripClosedAt && upEvents.dripClosedAt - tGone < 1500, '明文 http：客户端走了，上游 1.5 秒内跟着断', upEvents.dripClosedAt ? `${upEvents.dripClosedAt - tGone}ms` : '没断')
}
// 一直滴答的上游：tunnelMaxMs（3 秒）被断
{ const r = await rawReq('GET http://drip.test/ HTTP/1.1\r\nHost: drip.test\r\n\r\n', { ms: 8000 }); ok(r.end === 'closed' && r.ms >= 2500 && r.ms < 5000, '明文 http：一直滴答的上游到 tunnelMaxMs 被断', `${r.end} ${r.ms}ms`) }
// 隧道上限照旧（隧道里一直有来回，不会因为空闲被断）
{
  const s = origConnect({ host: '127.0.0.1', port: PPORT })
  s.on('error', () => {})
  const t0 = Date.now()
  let got = ''
  s.on('data', (d) => { got += d.toString('latin1') })
  s.on('connect', () => s.write('CONNECT tun.test:443 HTTP/1.1\r\nHost: tun.test:443\r\n\r\n'))
  const pinger = setInterval(() => { if (!s.destroyed) s.write('p') }, 400)
  const closedMs = await new Promise((r) => { s.on('close', () => r(Date.now() - t0)); setTimeout(() => r(-1), 8000) })
  clearInterval(pinger); s.destroy()
  ok(/^HTTP\/1\.1 200/.test(got) && closedMs >= 2500 && closedMs < 5000, '隧道：200，一直有来回也在 tunnelMaxMs 被断', `${got.slice(0, 12)} ${closedMs}ms`)
}
// maxConns 照旧
{
  const socks = []; const closed = []
  await Promise.all(Array.from({ length: 10 }, (_, i) => new Promise((r) => { const s = origConnect({ host: '127.0.0.1', port: PPORT }); s.on('error', () => {}); s.resume(); s.once('connect', r); s.once('close', () => { closed[i] = true; r() }); socks.push(s) })))
  await sleep(400)
  ok(closed.filter(Boolean).length === 2, 'maxConns 8：开 10 条，2 条立刻被断', `${closed.filter(Boolean).length}`)
  for (const s of socks) s.destroy()
  await sleep(300)
  const r = await get('ok.test'); ok(status(r.buf) === 200, 'maxConns：断完以后计数退回去，照常能用')
}
// 自家公网地址：前两次没问到，retryS（1 秒）后再问，问到了就拒
{
  let r = null
  const t0 = Date.now()
  for (let i = 0; i < 20; i++) { r = await rawReq(`CONNECT ${WAN}:443 HTTP/1.1\r\nHost: ${WAN}:443\r\n\r\n`, { ms: 3000 }); if (why(r.buf) === 'own-public-ip') break; await sleep(300) }
  ok(why(r.buf) === 'own-public-ip' && Date.now() - t0 < 8000 && wanCalls >= 3, '自家公网地址：没问到时 retryS 秒后再问，问到以后拒', `${status(r.buf)} ${why(r.buf)} 问了 ${wanCalls} 次`)
}
// 最后：代理还活着、日志里记了坏上游
{ const r = await get('ok.test'); ok(status(r.buf) === 200, '最后：代理还活着') }
ok(proxyLog.some((l) => l.includes('"bad-upstream-status"')), '代理日志记了 bad-upstream-status')
ok(!proxyLog.some((l) => l.includes('"fatal"')), '代理日志里没有 fatal')
console.log(`ROBUST ${n - bad}/${n} FAILED=${bad}`)
try { fs.rmSync(TMP, { recursive: true, force: true }) } catch {}
process.exit(bad ? 1 : 0)
