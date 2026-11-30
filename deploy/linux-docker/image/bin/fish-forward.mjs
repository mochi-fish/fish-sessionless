#!/usr/bin/env node
// fish-forward.mjs —— fish-egress 容器里的固定 TCP 转发（只认配置文件里写死的几条，不做别的）。
//
// 用法：node fish-forward.mjs <forward.json>          常驻转发
//       node fish-forward.mjs --check <forward.json>  健康检查：每条路由的端口都在听就退 0
// 配置：{"routes":[{"name","listen":{"host","port"},"target":{"host","port"},"allowFrom":[…]}]}
//   allowFrom 只认 IPv4 字面量，或 "@default-gateway"（启动时从 /proc/net/route 读本容器默认路由的网关，
//   也就是 127.0.0.1 上发布的端口经 docker-proxy 进来的源地址）。不在 allowFrom 里的连接立刻断开。
// 只转字节，不看内容；日志只记计数、拒绝和上游出错（不记内容）。收到 USR2 立刻打一行计数。
import net from 'node:net'
import { readFileSync } from 'node:fs'

const argv = process.argv.slice(2)
const CHECK = argv[0] === '--check'
const cfgPath = CHECK ? argv[1] : argv[0]
if (!cfgPath) { console.error('usage: fish-forward.mjs [--check] <forward.json>'); process.exit(2) }

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/
const HOSTNAME = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/i
const now = () => new Date().toISOString()
const log = (o) => process.stdout.write(JSON.stringify({ at: now(), ...o }) + '\n')
const fail = (msg) => { log({ fatal: msg }); process.exit(2) }

function defaultGateway () {
  let lines = []
  try { lines = readFileSync('/proc/net/route', 'utf8').trim().split('\n').slice(1) } catch { return null }
  for (const l of lines) {
    const f = l.trim().split(/\s+/)
    if (f[1] === '00000000' && /^[0-9A-F]{8}$/i.test(f[2]) && f[2] !== '00000000') {
      const g = f[2]
      return [6, 4, 2, 0].map(i => parseInt(g.substr(i, 2), 16)).join('.')
    }
  }
  return null
}

function loadConfig (p) {
  let cfg
  try { cfg = JSON.parse(readFileSync(p, 'utf8')) } catch (e) { fail(`config unreadable: ${e.message}`) }
  if (!cfg || !Array.isArray(cfg.routes) || cfg.routes.length === 0) fail('config: routes missing')
  const seen = new Set()
  return cfg.routes.map((r, i) => {
    const where = `routes[${i}]`
    if (!r || typeof r.name !== 'string' || !/^[a-z0-9-]{1,32}$/.test(r.name)) fail(`${where}.name`)
    const lh = r.listen?.host, lp = r.listen?.port, th = r.target?.host, tp = r.target?.port
    if (!(lh === '0.0.0.0' || IPV4.test(String(lh)))) fail(`${where}.listen.host`)
    if (!Number.isInteger(lp) || lp < 1 || lp > 65535) fail(`${where}.listen.port`)
    if (!(typeof th === 'string' && (IPV4.test(th) || HOSTNAME.test(th)))) fail(`${where}.target.host`)
    if (!Number.isInteger(tp) || tp < 1 || tp > 65535) fail(`${where}.target.port`)
    if (seen.has(lp)) fail(`${where}: listen port ${lp} used twice`)
    seen.add(lp)
    if (!Array.isArray(r.allowFrom) || r.allowFrom.length === 0) fail(`${where}.allowFrom must list sources`)
    for (const a of r.allowFrom) if (!(a === '@default-gateway' || IPV4.test(String(a)))) fail(`${where}.allowFrom: ${a}`)
    return { name: r.name, listen: { host: lh, port: lp }, target: { host: th, port: tp }, allowFrom: r.allowFrom.slice() }
  })
}

const routes = loadConfig(cfgPath)

// ---- --check：只看 /proc/net/tcp 里有没有在听，不连自己（连自己会被 allowFrom 拒、记成噪音） ----
if (CHECK) {
  const listening = new Set()
  for (const f of ['/proc/net/tcp', '/proc/net/tcp6']) {
    let text = ''
    try { text = readFileSync(f, 'utf8') } catch { continue }
    for (const line of text.trim().split('\n').slice(1)) {
      const cols = line.trim().split(/\s+/)
      if (cols[3] !== '0A') continue
      const [addrHex, portHex] = cols[1].split(':')
      const port = parseInt(portHex, 16)
      let host = '?'
      if (addrHex.length === 8) host = [6, 4, 2, 0].map(i => parseInt(addrHex.substr(i, 2), 16)).join('.')
      listening.add(`${host}:${port}`); listening.add(`*:${port}`)
    }
  }
  const missing = routes.filter(r => !listening.has(r.listen.host === '0.0.0.0' ? `0.0.0.0:${r.listen.port}` : `${r.listen.host}:${r.listen.port}`))
  if (missing.length) { console.error('not listening: ' + missing.map(r => r.name).join(',')); process.exit(1) }
  process.exit(0)
}

const gw = defaultGateway()
const stats = new Map()
const denyNoted = new Map()
const errNoted = new Map()
for (const r of routes) {
  r.allow = new Set(r.allowFrom.map(a => a === '@default-gateway' ? gw : a).filter(Boolean))
  if (r.allow.size === 0) fail(`${r.name}: allowFrom resolved to nothing (default gateway ${gw})`)
  stats.set(r.name, { accepted: 0, denied: 0, upstreamOk: 0, upstreamErr: 0, active: 0, bytesUp: 0, bytesDown: 0 })
}
log({ start: true, defaultGateway: gw, routes: routes.map(r => ({ name: r.name, listen: `${r.listen.host}:${r.listen.port}`, target: `${r.target.host}:${r.target.port}`, allow: [...r.allow] })) })

const norm = (a) => String(a || '').replace(/^::ffff:/, '')
const sockets = new Set()
let lastStats = ''
function printStats (force) {
  const s = JSON.stringify(Object.fromEntries(stats))
  if (force || s !== lastStats) { log({ stats: Object.fromEntries(stats) }); lastStats = s }
}
setInterval(() => printStats(false), 10 * 60 * 1000).unref()
process.on('SIGUSR2', () => printStats(true))

const servers = []
for (const r of routes) {
  const st = stats.get(r.name)
  const srv = net.createServer({ allowHalfOpen: true, pauseOnConnect: true }, (c) => {
    const ra = norm(c.remoteAddress)
    if (!r.allow.has(ra)) {
      st.denied++
      const k = `${r.name}|${ra}`
      const last = denyNoted.get(k) || 0
      if (Date.now() - last > 10 * 60 * 1000) { denyNoted.set(k, Date.now()); log({ deny: r.name, from: ra }) }
      c.destroy()
      return
    }
    st.accepted++; st.active++
    sockets.add(c)
    c.setKeepAlive(true, 60000); c.setNoDelay(true)
    const u = net.connect({ host: r.target.host, port: r.target.port, family: 4, allowHalfOpen: true })
    sockets.add(u)
    u.setKeepAlive(true, 60000); u.setNoDelay(true)
    const connectTimer = setTimeout(() => { if (u.connecting) u.destroy(new Error('connect timeout')) }, 10000)
    let finished = false
    const finish = () => {
      if (finished) return
      finished = true
      clearTimeout(connectTimer)
      st.active--
      st.bytesUp += c.bytesRead || 0
      st.bytesDown += u.bytesRead || 0
      sockets.delete(c); sockets.delete(u)
    }
    u.once('connect', () => { clearTimeout(connectTimer); st.upstreamOk++; c.pipe(u); u.pipe(c); c.resume() })
    u.on('error', (e) => {
      st.upstreamErr++
      const last = errNoted.get(r.name) || 0
      if (Date.now() - last > 60 * 1000) { errNoted.set(r.name, Date.now()); log({ upstreamError: r.name, code: e.code || e.message }) }
      c.destroy()
    })
    c.on('error', () => u.destroy())
    c.on('close', () => { u.destroy(); finish() })
    u.on('close', () => { c.destroy(); finish() })
  })
  srv.on('error', (e) => fail(`${r.name}: listen ${r.listen.host}:${r.listen.port}: ${e.code || e.message}`))
  srv.listen({ host: r.listen.host, port: r.listen.port })
  servers.push(srv)
}

function shutdown (sig) {
  log({ stopping: sig })
  printStats(true)
  for (const s of servers) s.close()
  for (const s of sockets) s.destroy()
  setTimeout(() => process.exit(0), 200).unref()
}
process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))
