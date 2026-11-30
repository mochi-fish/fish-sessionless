#!/usr/bin/env node
// fish-webproxy.mjs —— 大肥鱼的出网代理：HTTP 代理（CONNECT 走 https、绝对地址的 GET/HEAD 走 http），
// 外加一个只答公网 A 记录的小 DNS。只用 node 标准库，跑在 fish-proxy 容器里（和 DSH 同一个镜像，非 root，只读根）。
//
// 为什么这样做：
//   DSH 容器只接 internal 网络（fish-int），没有缺省路由；要上公网只能经这里。这里在「连之前」把目标名字解析一次，
//   每个解析出来的地址都核一遍（不是公网就整条拒），然后**只连核过的那个地址**（钉住，不再让任何人重新解析），
//   所以指到内网的名字、十进制 / 十六进制写法的 IP、跳转到内网都过不去：
//   跳转不在这里跟，客户端跟跳转时下一跳又是一次新的代理请求，照样从头核。
//   只出 IPv4；IPv6 字面量一律拒。
//
// 用法：node fish-webproxy.mjs <webproxy.json>           常驻
//       node fish-webproxy.mjs --check <webproxy.json>   健康检查：代理口和 DNS 口都在听就退 0（只看 /proc，不连自己）
// 作为模块 import 时不起服务，只导出几个纯函数给单元测试（tests/test-webproxy-unit.mjs）；
// main 也导出，给 tests/test-webproxy-robust.mjs 在进程里起一个、换掉 dns / http / net 的出口做坏上游的测试。
//
// 配置（只认这些键，多了少了都退 2）：
//   listen       {host, port}            代理口，只听 fish-int 上自己的地址
//   dns          {host, port, ttl}       DNS 口（UDP + TCP）；port 0 = 不开 DNS
//   allowFrom    [IPv4…]                 只认这些来源（DSH 那个地址）；别的连接立刻断，DNS 包直接丢
//   connectPorts [端口…]                 CONNECT 只许这些口（缺省 80、443、8080、8443；undici 的 ProxyAgent 连 http:// 也走 CONNECT，所以 80 要在）
//   httpPorts    [端口…]                 绝对地址的 http 请求只许这些口（缺省 80、8080）
//   httpMethods  [方法…]                 http 只许这些方法（缺省 GET、HEAD）；https 在隧道里，这里看不见
//   denyCidrs    ["a.b.c.d/n"…]          另加要拒的段（缺省空；内网、保留段已经写死在代码里）
//   wanSelf      {enabled, everyS, retryS, resolver, name}  定时问一次「我在公网上的 IPv4 是哪个」（缺省 OpenDNS 的 myip；还没问到时每 retryS 秒再问），
//                问到就把它也拒掉：防回环 NAT（从里面打自家公网地址，可能落到路由器的管理页或端口转发上）
//   limits       {maxConns, connectTimeoutMs, idleTimeoutMs, tunnelMaxMs, headersTimeoutMs, maxAddrs}
//   stats        {file, everyS}          可选：定时写一份计数（只有数，没有名字）
// 日志：每条代理请求一行 JSON（来源、host、端口、连的地址、放 / 拒和原因、字节数、毫秒），不记路径和内容；
//       DNS 只记拒的和出错的（放行的只计数）。收到 USR2 立刻打一行计数。
import net from 'node:net'
import http from 'node:http'
import dgram from 'node:dgram'
import dns from 'node:dns'
import { readFileSync, writeFileSync, renameSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

// ------------------------------------------------------------------ 地址分类（纯函数）
const IPV4_STRICT = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/
export const isIPv4 = (s) => IPV4_STRICT.test(String(s))
export function ipv4ToInt (s) {
  const p = String(s).split('.').map(Number)
  return ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3]
}
export function parseCidr (c) {
  const m = /^([0-9.]+)\/(\d{1,2})$/.exec(String(c))
  if (!m || !isIPv4(m[1]) || Number(m[2]) > 32) throw new Error(`bad cidr ${c}`)
  const bits = Number(m[2])
  const mask = bits === 0 ? 0 : ((0xffffffff << (32 - bits)) >>> 0)
  return { base: (ipv4ToInt(m[1]) & mask) >>> 0, mask, text: c }
}
// IANA IPv4 Special-Purpose Address Registry 里不是「全球可达」的，加上组播和 240/4。
// 局域网 192.168/16、tailnet 和 CGNAT 100.64/10、docker 各网桥 172.16/12、回环、链路本地（含云上 metadata 169.254.169.254）都在这里。
export const SPECIAL_V4 = [
  ['0.0.0.0/8', 'this-network'],
  ['10.0.0.0/8', 'private'],
  ['100.64.0.0/10', 'cgnat-tailnet'],
  ['127.0.0.0/8', 'loopback'],
  ['169.254.0.0/16', 'link-local'],
  ['172.16.0.0/12', 'private-docker'],
  ['192.0.0.0/24', 'ietf-protocol'],
  ['192.0.2.0/24', 'documentation'],
  ['192.31.196.0/24', 'as112'],
  ['192.52.193.0/24', 'amt'],
  ['192.88.99.0/24', '6to4-relay'],
  ['192.168.0.0/16', 'private-lan'],
  ['192.175.48.0/24', 'as112'],
  ['198.18.0.0/15', 'benchmark'],
  ['198.51.100.0/24', 'documentation'],
  ['203.0.113.0/24', 'documentation'],
  ['224.0.0.0/4', 'multicast'],
  ['240.0.0.0/4', 'reserved-broadcast']
].map(([c, why]) => ({ ...parseCidr(c), why }))

// classifyV4(ip, extra) → null（公网，可以连）或者拒的原因
export function classifyV4 (ip, extra = []) {
  if (!isIPv4(ip)) return 'not-ipv4'
  const n = ipv4ToInt(ip)
  for (const r of SPECIAL_V4) if (((n & r.mask) >>> 0) === r.base) return r.why
  for (const r of extra) if (((n & r.mask) >>> 0) === r.base) return r.why || 'denied-extra'
  return null
}

// 主机名：字母数字、- 和 _，每段 1–63，总长 ≤ 253；末尾一个点去掉。
// 最后一段全是数字或 0x 开头的十六进制（像 2130706433、0x7f.1、127.1）一律拒：那是 IP 的怪写法，不是名字。
const LABEL = /^[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?$/
export function checkHostname (h) {
  let s = String(h).toLowerCase()
  if (s.endsWith('.')) s = s.slice(0, -1)
  if (s.length === 0 || s.length > 253) return { err: 'bad-hostname' }
  const labels = s.split('.')
  if (!labels.every((l) => LABEL.test(l))) return { err: 'bad-hostname' }
  const last = labels[labels.length - 1]
  if (/^[0-9]+$/.test(last) || /^0x[0-9a-f]*$/.test(last)) return { err: 'numeric-host' }
  return { name: s }
}

// CONNECT 的目标：host:port，或者 [v6]:port（拒）
export function parseAuthority (a) {
  const s = String(a)
  if (s.startsWith('[')) return { err: 'ipv6-not-supported' }
  const i = s.lastIndexOf(':')
  if (i <= 0) return { err: 'bad-authority' }
  const host = s.slice(0, i)
  const ps = s.slice(i + 1)
  if (!/^[0-9]{1,5}$/.test(ps)) return { err: 'bad-port' }
  const port = Number(ps)
  if (port < 1 || port > 65535) return { err: 'bad-port' }
  if (host.includes(':')) return { err: 'ipv6-not-supported' }
  return { host, port }
}

// ------------------------------------------------------------------ DNS 报文（纯函数）
// parseDnsQuery(buf) → {id, rd, name, qtype, qclass, question(Buffer)} 或 {err, id}
export function parseDnsQuery (m) {
  if (!Buffer.isBuffer(m) || m.length < 12 || m.length > 1232) return { err: 'short' }
  const id = m.readUInt16BE(0)
  const flags = m.readUInt16BE(2)
  if (flags & 0x8000) return { err: 'not-query', id, drop: true }
  const opcode = (flags >> 11) & 0xf
  const rd = (flags >> 8) & 1
  if (opcode !== 0) return { err: 'opcode', id, rd, rcode: 4 }
  if (m.readUInt16BE(4) !== 1 || m.readUInt16BE(6) !== 0 || m.readUInt16BE(8) !== 0 || m.readUInt16BE(10) > 1) return { err: 'counts', id, rd, rcode: 1 }
  let o = 12
  const labels = []
  let total = 0
  for (;;) {
    if (o >= m.length) return { err: 'trunc', id, rd, rcode: 1 }
    const len = m[o]
    if (len === 0) { o++; break }
    if (len & 0xc0) return { err: 'pointer', id, rd, rcode: 1 }
    if (o + 1 + len > m.length) return { err: 'trunc', id, rd, rcode: 1 }
    const lab = m.subarray(o + 1, o + 1 + len)
    if (!lab.every((b) => (b >= 0x30 && b <= 0x39) || (b >= 0x41 && b <= 0x5a) || (b >= 0x61 && b <= 0x7a) || b === 0x2d || b === 0x5f)) return { err: 'label-chars', id, rd, rcode: 5 }
    labels.push(lab.toString('latin1').toLowerCase())
    total += len + 1
    if (total > 254) return { err: 'name-long', id, rd, rcode: 1 }
    o += 1 + len
  }
  if (o + 4 > m.length) return { err: 'trunc', id, rd, rcode: 1 }
  const qtype = m.readUInt16BE(o)
  const qclass = m.readUInt16BE(o + 2)
  return { id, rd, name: labels.join('.'), qtype, qclass, question: Buffer.from(m.subarray(12, o + 4)) }
}
// buildDnsResponse({id, rd, question, rcode, answers:[ipv4…], ttl})
export function buildDnsResponse ({ id, rd = 0, question = null, rcode = 0, answers = [], ttl = 30 }) {
  const h = Buffer.alloc(12)
  h.writeUInt16BE(id & 0xffff, 0)
  h.writeUInt16BE(0x8000 | (rd ? 0x0100 : 0) | 0x0080 | (rcode & 0xf), 2)
  h.writeUInt16BE(question ? 1 : 0, 4)
  h.writeUInt16BE(question ? answers.length : 0, 6)
  const parts = [h]
  if (question) {
    parts.push(question)
    for (const ip of answers) {
      const a = Buffer.alloc(16)
      a.writeUInt16BE(0xc00c, 0); a.writeUInt16BE(1, 2); a.writeUInt16BE(1, 4); a.writeUInt32BE(ttl >>> 0, 6); a.writeUInt16BE(4, 10)
      ip.split('.').forEach((x, i) => { a[12 + i] = Number(x) })
      parts.push(a)
    }
  }
  return Buffer.concat(parts)
}

// ------------------------------------------------------------------ 配置
const KNOWN = new Set(['listen', 'dns', 'allowFrom', 'connectPorts', 'httpPorts', 'httpMethods', 'denyCidrs', 'wanSelf', 'limits', 'stats', '_'])
export function loadConfig (text) {
  const c = JSON.parse(text)
  for (const k of Object.keys(c)) if (!KNOWN.has(k)) throw new Error(`unknown key ${k}`)
  const port = (p, where) => { if (!Number.isInteger(p) || p < 0 || p > 65535) throw new Error(`${where} port`); return p }
  if (!c.listen || !isIPv4(c.listen.host)) throw new Error('listen.host must be an IPv4 literal')
  port(c.listen.port, 'listen')
  const d = c.dns ?? { port: 0 }
  if (d.port !== 0 && !isIPv4(d.host)) throw new Error('dns.host must be an IPv4 literal')
  port(d.port, 'dns')
  if (!Array.isArray(c.allowFrom) || c.allowFrom.length === 0 || !c.allowFrom.every(isIPv4)) throw new Error('allowFrom must list IPv4 sources')
  const ports = (a, dflt, where) => { const v = a ?? dflt; if (!Array.isArray(v) || !v.every((p) => Number.isInteger(p) && p >= 1 && p <= 65535)) throw new Error(where); return new Set(v) }
  const methods = c.httpMethods ?? ['GET', 'HEAD']
  if (!Array.isArray(methods) || !methods.every((m) => /^[A-Z]{3,7}$/.test(m)) || methods.includes('CONNECT')) throw new Error('httpMethods')
  const L = { maxConns: 64, connectTimeoutMs: 10000, idleTimeoutMs: 120000, tunnelMaxMs: 900000, headersTimeoutMs: 15000, maxAddrs: 3, ...(c.limits ?? {}) }
  for (const [k, v] of Object.entries(L)) if (!Number.isInteger(v) || v < 1) throw new Error(`limits.${k}`)
  const w = { enabled: false, everyS: 600, retryS: 30, resolver: '208.67.222.222', name: 'myip.opendns.com', ...(c.wanSelf ?? {}) }
  if (w.enabled && (!isIPv4(w.resolver) || classifyV4(w.resolver) || !/^[a-z0-9.-]+$/.test(w.name) || !(w.everyS >= 60) || !(Number.isInteger(w.retryS) && w.retryS >= 1 && w.retryS <= w.everyS))) throw new Error('wanSelf')
  return {
    listen: { host: c.listen.host, port: c.listen.port },
    dns: { host: d.host ?? null, port: d.port, ttl: Number.isInteger(d.ttl) && d.ttl >= 0 && d.ttl <= 3600 ? d.ttl : 30 },
    allowFrom: new Set(c.allowFrom),
    connectPorts: ports(c.connectPorts, [80, 443, 8080, 8443], 'connectPorts'),
    httpPorts: ports(c.httpPorts, [80, 8080], 'httpPorts'),
    httpMethods: new Set(methods),
    denyCidrs: (c.denyCidrs ?? []).map((x) => ({ ...parseCidr(x), why: 'denied-extra' })),
    wanSelf: w,
    limits: L,
    stats: c.stats && typeof c.stats.file === 'string' ? { file: c.stats.file, everyS: Math.max(5, Number(c.stats.everyS) || 15) } : null
  }
}

// ------------------------------------------------------------------ 常驻
function listeningOn (proto, host, port) {
  const files = proto === 'tcp' ? ['/proc/net/tcp'] : ['/proc/net/udp']
  for (const f of files) {
    let text = ''
    try { text = readFileSync(f, 'utf8') } catch { continue }
    for (const line of text.trim().split('\n').slice(1)) {
      const cols = line.trim().split(/\s+/)
      if (proto === 'tcp' && cols[3] !== '0A') continue
      const [addrHex, portHex] = cols[1].split(':')
      if (parseInt(portHex, 16) !== port) continue
      const a = [6, 4, 2, 0].map((i) => parseInt(addrHex.substr(i, 2), 16)).join('.')
      if (a === host || a === '0.0.0.0') return true
    }
  }
  return false
}

export async function main () {
  const argv = process.argv.slice(2)
  const CHECK = argv[0] === '--check'
  const cfgPath = CHECK ? argv[1] : argv[0]
  if (!cfgPath) { console.error('usage: fish-webproxy.mjs [--check] <webproxy.json>'); process.exit(2) }
  const now = () => new Date().toISOString()
  const log = (o) => process.stdout.write(JSON.stringify({ at: now(), ...o }) + '\n')
  let cfg
  try { cfg = loadConfig(readFileSync(cfgPath, 'utf8')) } catch (e) { log({ fatal: `config: ${e.message}` }); process.exit(2) }

  if (CHECK) {
    const miss = []
    if (!listeningOn('tcp', cfg.listen.host, cfg.listen.port)) miss.push('proxy')
    if (cfg.dns.port && !listeningOn('udp', cfg.dns.host, cfg.dns.port)) miss.push('dns-udp')
    if (cfg.dns.port && !listeningOn('tcp', cfg.dns.host, cfg.dns.port)) miss.push('dns-tcp')
    if (miss.length) { console.error('not listening: ' + miss.join(',')); process.exit(1) }
    process.exit(0)
  }

  const stats = {
    connect: { ok: 0, denied: 0, failed: 0 }, http: { ok: 0, denied: 0, failed: 0 },
    dns: { answered: 0, nodata: 0, denied: 0, nxdomain: 0, servfail: 0, refused: 0, dropped: 0 },
    deniedSource: 0, active: 0, bytesUp: 0, bytesDown: 0, wanSelf: null
  }
  const wanDeny = { ip: null, cidr: null }
  const extraDeny = () => (wanDeny.cidr ? [...cfg.denyCidrs, wanDeny.cidr] : cfg.denyCidrs)
  const norm = (a) => String(a || '').replace(/^::ffff:/, '')
  const noted = new Map()
  const rare = (key, everyMs, o) => { const t = noted.get(key) || 0; if (Date.now() - t > everyMs) { noted.set(key, Date.now()); log(o) } }

  // 解析 + 核：所有地址都得是公网，否则整条拒；返回核过的地址（最多 maxAddrs 个）
  async function resolveChecked (rawHost) {
    if (isIPv4(rawHost)) {
      const why = classifyV4(rawHost, extraDeny())
      return why ? { deny: why } : { addrs: [rawHost] }
    }
    const h = checkHostname(rawHost)
    if (h.err) return { deny: h.err }
    let res
    try { res = await dns.promises.lookup(h.name, { all: true, family: 4, verbatim: true }) } catch (e) {
      return { fail: e.code === 'ENOTFOUND' || e.code === 'ENODATA' ? 'nxdomain' : `dns-${e.code || 'error'}` }
    }
    const addrs = [...new Set(res.map((r) => r.address))]
    if (addrs.length === 0) return { fail: 'nxdomain' }
    for (const a of addrs) { const why = classifyV4(a, extraDeny()); if (why) return { deny: `resolves-${why}`, name: h.name } }
    return { addrs: addrs.slice(0, cfg.limits.maxAddrs), name: h.name }
  }
  function connectFirst (addrs, port) {
    return new Promise((resolve) => {
      let i = 0
      const tryNext = (lastErr) => {
        if (i >= addrs.length) return resolve({ err: lastErr || 'connect-failed' })
        const ip = addrs[i++]
        const s = net.connect({ host: ip, port, family: 4 })
        const t = setTimeout(() => s.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })), cfg.limits.connectTimeoutMs)
        s.once('connect', () => { clearTimeout(t); s.removeAllListeners('error'); resolve({ sock: s, ip }) })
        s.once('error', (e) => { clearTimeout(t); s.destroy(); tryNext(e.code || 'connect-error') })
      }
      tryNext()
    })
  }

  // ---------------- 代理口 ----------------
  const server = http.createServer()
  server.headersTimeout = cfg.limits.headersTimeoutMs
  server.requestTimeout = cfg.limits.headersTimeoutMs * 2
  server.keepAliveTimeout = 5000
  server.on('connection', (sock) => {
    const ra = norm(sock.remoteAddress)
    if (!cfg.allowFrom.has(ra)) {
      stats.deniedSource++
      rare(`src|${ra}`, 10 * 60 * 1000, { deny: 'source', from: ra })
      sock.destroy()
      return
    }
    if (stats.active >= cfg.limits.maxConns) { rare('maxconns', 60000, { deny: 'max-conns', active: stats.active }); sock.destroy(); return }
    stats.active++
    sock.once('close', () => { stats.active-- })
    sock.on('error', () => {})
    // 一个字都不发、或请求头一直不发完的连接：node 自己的检查在 headersTimeoutMs 之后（每 30 秒查一次）经 clientError 回 400 断掉（实测约 38 秒），这里不另设
  })
  server.on('clientError', (err, sock) => { try { sock.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n') } catch {} void err })

  const denyText = (why) => `fish-webproxy: denied (${why})\n`
  function denyConnect (sock, status, why) {
    const body = denyText(why)
    try { sock.end(`HTTP/1.1 ${status} ${status === 403 ? 'Forbidden' : status === 502 ? 'Bad Gateway' : status === 504 ? 'Gateway Timeout' : 'Bad Request'}\r\nX-Fish-Proxy: ${why}\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`) } catch {}
  }

  server.on('connect', async (req, csock, head) => {
    const t0 = Date.now()
    const from = norm(csock.remoteAddress)
    const ent = { ev: 'connect', from, target: String(req.url).slice(0, 300) }
    const a = parseAuthority(req.url)
    if (a.err) { stats.connect.denied++; log({ ...ent, allow: false, why: a.err }); return denyConnect(csock, 403, a.err) }
    ent.host = a.host; ent.port = a.port; delete ent.target
    if (!cfg.connectPorts.has(a.port)) { stats.connect.denied++; log({ ...ent, allow: false, why: 'port' }); return denyConnect(csock, 403, 'port') }
    const r = await resolveChecked(a.host)
    if (r.deny) { stats.connect.denied++; log({ ...ent, allow: false, why: r.deny }); return denyConnect(csock, 403, r.deny) }
    if (r.fail) { stats.connect.failed++; log({ ...ent, allow: false, why: r.fail }); return denyConnect(csock, 502, r.fail) }
    if (csock.destroyed) return
    const c = await connectFirst(r.addrs, a.port)
    if (c.err) { stats.connect.failed++; log({ ...ent, allow: true, ok: false, why: c.err, ms: Date.now() - t0 }); return denyConnect(csock, c.err === 'ETIMEDOUT' ? 504 : 502, c.err) }
    const u = c.sock
    if (csock.destroyed) { u.destroy(); return }
    stats.connect.ok++
    csock.write('HTTP/1.1 200 Connection Established\r\n\r\n')
    if (head && head.length) u.write(head)
    u.setNoDelay(true); csock.setNoDelay(true)
    u.setTimeout(cfg.limits.idleTimeoutMs, () => u.destroy())
    csock.setTimeout(cfg.limits.idleTimeoutMs, () => csock.destroy())
    const life = setTimeout(() => { u.destroy(); csock.destroy() }, cfg.limits.tunnelMaxMs)
    let done = false
    const fin = () => {
      if (done) return
      done = true
      clearTimeout(life)
      const up = csock.bytesRead, down = u.bytesRead
      stats.bytesUp += up; stats.bytesDown += down
      log({ ...ent, allow: true, ok: true, ip: c.ip, up, down, ms: Date.now() - t0 })
    }
    u.on('error', () => csock.destroy())
    csock.on('error', () => u.destroy())
    u.on('close', () => { csock.destroy(); fin() })
    csock.on('close', () => { u.destroy(); fin() })
    u.pipe(csock); csock.pipe(u)
  })

  server.on('upgrade', (req, sock) => { stats.http.denied++; log({ ev: 'http', from: norm(sock.remoteAddress), allow: false, why: 'upgrade' }); denyConnect(sock, 403, 'upgrade') })

  const HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'proxy-authorization', 'proxy-authenticate', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'host'])
  server.on('request', async (req, res) => {
    const t0 = Date.now()
    const from = norm(req.socket.remoteAddress)
    const ent = { ev: 'http', from, method: req.method }
    const deny = (status, why, counter = 'denied') => {
      stats.http[counter]++
      log({ ...ent, allow: false, why })
      const body = denyText(why)
      res.writeHead(status, { 'content-type': 'text/plain', 'content-length': Buffer.byteLength(body), 'x-fish-proxy': why, connection: 'close' })
      res.end(body)
    }
    let u
    try { u = new URL(req.url) } catch { return deny(400, 'not-absolute-url') }
    if (!/^https?:\/\//i.test(req.url)) return deny(400, 'not-absolute-url')
    if (u.protocol !== 'http:') return deny(400, 'scheme')
    ent.host = u.hostname; ent.port = Number(u.port || 80)
    if (u.username || u.password) return deny(403, 'credentials-in-url')
    if (!cfg.httpMethods.has(req.method)) return deny(403, 'method')
    if (!cfg.httpPorts.has(ent.port)) return deny(403, 'port')
    if (u.hostname.startsWith('[')) return deny(403, 'ipv6-not-supported')
    const r = await resolveChecked(u.hostname)
    if (r.deny) return deny(403, r.deny)
    if (r.fail) return deny(502, r.fail, 'failed')
    const headers = {}
    const connList = String(req.headers.connection || '').toLowerCase().split(',').map((x) => x.trim()).filter(Boolean)
    for (const [k, v] of Object.entries(req.headers)) if (!HOP.has(k) && !connList.includes(k)) headers[k] = v
    headers.host = u.host
    headers.connection = 'close'
    if (res.destroyed || req.socket.destroyed) return   // 解析的时候客户端已经走了：不去连
    let tried = 0
    let cur = null
    // 明文 http 这条也有总时长上限（和隧道同一个 tunnelMaxMs），客户端走了上游跟着断（以前要等上游空闲 2 分钟）
    const life = setTimeout(() => { if (cur) cur.destroy(); res.destroy() }, cfg.limits.tunnelMaxMs)
    res.once('close', () => { clearTimeout(life); if (cur) cur.destroy() })
    const fail502 = (ip, why, extra = {}) => {
      stats.http.failed++
      log({ ...ent, allow: true, ok: false, ip, why, ...extra })
      if (!res.headersSent) { const body = denyText(why); res.writeHead(502, { 'content-type': 'text/plain', 'content-length': Buffer.byteLength(body), 'x-fish-proxy': why, connection: 'close' }); res.end(body) } else res.destroy()
    }
    res.on('error', () => {})
    const attempt = () => {
      const ip = r.addrs[tried++]
      let up
      try {
        up = http.request({ host: ip, port: ent.port, family: 4, method: req.method, path: (u.pathname || '/') + u.search, headers, setHost: false, agent: false, timeout: cfg.limits.connectTimeoutMs })
      } catch (e) { return fail502(ip, e.code || 'bad-request') }   // 同步抛（比如头里有怪字）也不让进程崩
      cur = up
      let connected = false
      up.on('socket', (s) => s.once('connect', () => { connected = true }))
      up.on('timeout', () => up.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })))
      up.on('error', (e) => {
        if (!connected && tried < r.addrs.length && !res.headersSent && !res.destroyed) return attempt()
        fail502(ip, e.code || 'upstream-error')
      })
      // 没要升级上游却回 101：node 不发 response、也不报错，只把连接关了；客户端会一直挂着。这里直接 502
      up.on('upgrade', (ur, s) => { s.destroy(); fail502(ip, 'bad-upstream-status', { status: ur.statusCode }) })
      up.on('close', () => { if (cur === up && !res.headersSent && !res.destroyed) fail502(ip, 'upstream-closed') })
      up.on('response', (ur) => {
        // 上游回「HTTP/1.1 099」「000」时 node 照样交来 statusCode 99 / 0，res.writeHead 会抛、整个代理进程崩掉（实测）；
        // 101（没要升级却回了升级）也不转。这些一律 502，代理不崩。
        const sc = ur.statusCode
        const out = {}
        const cl = String(ur.headers.connection || '').toLowerCase().split(',').map((x) => x.trim())
        for (const [k, v] of Object.entries(ur.headers)) if (!HOP.has(k) && !cl.includes(k)) out[k] = v
        if (ur.headers['transfer-encoding'] === undefined && ur.headers['content-length'] === undefined) out.connection = 'close'
        let ok = Number.isInteger(sc) && sc >= 200 && sc <= 999
        if (ok) { try { res.writeHead(sc, out) } catch { ok = false } }
        if (!ok) { ur.destroy(); up.destroy(); return fail502(ip, 'bad-upstream-status', { status: sc }) }
        ur.setTimeout(cfg.limits.idleTimeoutMs, () => ur.destroy())
        ur.pipe(res)
        ur.on('end', () => { stats.http.ok++; stats.bytesDown += ur.socket?.bytesRead ?? 0; log({ ...ent, allow: true, ok: true, ip, status: sc, ms: Date.now() - t0 }) })
        ur.on('error', () => res.destroy())
      })
      req.pipe(up)
    }
    attempt()
  })
  server.on('error', (e) => { log({ fatal: `listen ${cfg.listen.host}:${cfg.listen.port}: ${e.code || e.message}` }); process.exit(2) })
  server.listen({ host: cfg.listen.host, port: cfg.listen.port })

  // ---------------- DNS 口 ----------------
  async function answerDns (pkt, from) {
    if (!cfg.allowFrom.has(from)) { stats.dns.dropped++; rare(`dsrc|${from}`, 10 * 60 * 1000, { dnsDeny: 'source', from }); return null }
    const q = parseDnsQuery(pkt)
    if (q.err) {
      if (q.drop || q.id === undefined) { stats.dns.dropped++; return null }
      stats.dns.refused++
      rare(`dq|${q.err}`, 60000, { dns: 'bad-query', why: q.err })
      return buildDnsResponse({ id: q.id, rd: q.rd, rcode: q.rcode ?? 1 })
    }
    const base = { id: q.id, rd: q.rd, question: q.question, ttl: cfg.dns.ttl }
    if (q.qclass !== 1) { stats.dns.refused++; return buildDnsResponse({ ...base, rcode: 5 }) }
    if (q.qtype === 28) { stats.dns.nodata++; return buildDnsResponse({ ...base, rcode: 0 }) }   // AAAA：没有（只出 IPv4）
    if (q.qtype !== 1) { stats.dns.refused++; rare(`dt|${q.qtype}`, 60000, { dns: 'refused-type', qtype: q.qtype }); return buildDnsResponse({ ...base, rcode: 5 }) }
    if (isIPv4(q.name)) { stats.dns.nxdomain++; return buildDnsResponse({ ...base, rcode: 3 }) }
    const r = await resolveChecked(q.name)
    if (r.deny) { stats.dns.denied++; log({ dns: 'deny', name: q.name.slice(0, 253), why: r.deny }); return buildDnsResponse({ ...base, rcode: 3 }) }
    if (r.fail) {
      if (r.fail === 'nxdomain') { stats.dns.nxdomain++; return buildDnsResponse({ ...base, rcode: 3 }) }
      stats.dns.servfail++; rare(`dsf|${r.fail}`, 60000, { dns: 'servfail', why: r.fail }); return buildDnsResponse({ ...base, rcode: 2 })
    }
    stats.dns.answered++
    return buildDnsResponse({ ...base, rcode: 0, answers: r.addrs.slice(0, 8) })
  }
  if (cfg.dns.port) {
    const udp = dgram.createSocket('udp4')
    // 同时在查的名字有上限（查名字走 libuv 线程池，和代理口的查名字共用；一下子灌几千个随机名字会把代理口也拖住）
    let dnsPending = 0
    const DNS_PENDING_MAX = 64
    udp.on('message', async (m, rinfo) => {
      if (dnsPending >= DNS_PENDING_MAX) { stats.dns.dropped++; rare('dnsbusy', 60000, { dns: 'busy-drop', pending: dnsPending }); return }
      dnsPending++
      // send 不带回调时出错会变成 socket 的 'error' 事件，下面那个处理器是给 bind 失败用的、会让整个代理退出
      try { const out = await answerDns(m, norm(rinfo.address)); if (out) udp.send(out, rinfo.port, rinfo.address, (e) => { if (e) rare('dnssend', 60000, { dns: 'send-error', why: e.code || e.message }) }) } catch (e) { rare('dnserr', 60000, { dns: 'error', why: e.message }) } finally { dnsPending-- }
    })
    udp.on('error', (e) => { log({ fatal: `dns udp: ${e.code || e.message}` }); process.exit(2) })
    udp.bind(cfg.dns.port, cfg.dns.host)
    const tcp = net.createServer((s) => {
      const from = norm(s.remoteAddress)
      if (!cfg.allowFrom.has(from)) { stats.dns.dropped++; s.destroy(); return }
      s.setTimeout(10000, () => s.destroy())
      let buf = Buffer.alloc(0)
      let busy = false
      const pump = async () => {
        if (busy) return
        busy = true
        try {
          while (buf.length >= 2 && !s.destroyed) {
            const len = buf.readUInt16BE(0)
            if (buf.length < 2 + len) break
            const pkt = Buffer.from(buf.subarray(2, 2 + len))
            buf = buf.subarray(2 + len)
            const out = await answerDns(pkt, from)
            if (!out) { s.destroy(); break }
            const l = Buffer.alloc(2); l.writeUInt16BE(out.length, 0)
            s.write(Buffer.concat([l, out]))
          }
        } catch { s.destroy() } finally { busy = false }
      }
      s.on('data', (chunk) => {
        buf = Buffer.concat([buf, chunk])
        if (buf.length > 4096) { s.destroy(); return }
        pump()
      })
      s.on('error', () => {})
    })
    tcp.maxConnections = 8   // TCP 的 DNS 口同时最多 8 条（每条一次只查一个）
    tcp.on('error', (e) => { log({ fatal: `dns tcp: ${e.code || e.message}` }); process.exit(2) })
    tcp.listen({ host: cfg.dns.host, port: cfg.dns.port })
  }

  // ---------------- 自家公网地址（防回环 NAT） ----------------
  if (cfg.wanSelf.enabled) {
    const resolver = new dns.promises.Resolver({ timeout: 3000, tries: 2 })
    resolver.setServers([cfg.wanSelf.resolver])
    const probe = async () => {
      try {
        const ips = await resolver.resolve4(cfg.wanSelf.name)
        const ip = ips.find((x) => isIPv4(x) && !classifyV4(x))
        if (ip && ip !== wanDeny.ip) { wanDeny.ip = ip; wanDeny.cidr = { ...parseCidr(ip + '/32'), why: 'own-public-ip' }; stats.wanSelf = 'known'; log({ wanSelf: 'denied', changed: true }) }
        if (!ip) rare('wan-none', 3600000, { wanSelf: 'no-public-answer' })
      } catch (e) { rare('wan-err', 3600000, { wanSelf: 'probe-failed', why: e.code || e.message }) }
      // 还没问到过的时候不等 everyS（缺省 10 分钟），retryS（缺省 30 秒）后再问；问到以后照 everyS
      if (!wanDeny.ip && !wanRetry) { wanRetry = setTimeout(() => { wanRetry = null; probe() }, cfg.wanSelf.retryS * 1000); wanRetry.unref() }
    }
    let wanRetry = null
    probe()
    setInterval(probe, cfg.wanSelf.everyS * 1000).unref()
  }

  // ---------------- 计数 ----------------
  const snapshot = () => ({ ...stats, connect: { ...stats.connect }, http: { ...stats.http }, dns: { ...stats.dns } })
  let last = ''
  const printStats = (force) => { const s = JSON.stringify(snapshot()); if (force || s !== last) { log({ stats: snapshot() }); last = s } }
  setInterval(() => printStats(false), 10 * 60 * 1000).unref()
  process.on('SIGUSR2', () => printStats(true))
  if (cfg.stats) {
    const write = () => { try { const tmp = cfg.stats.file + '.tmp'; writeFileSync(tmp, JSON.stringify({ at: now(), ...snapshot() }) + '\n'); renameSync(tmp, cfg.stats.file) } catch (e) { rare('statsfile', 3600000, { statsFile: e.code || e.message }) } }
    write()
    setInterval(write, cfg.stats.everyS * 1000).unref()
  }
  log({ start: true, listen: `${cfg.listen.host}:${cfg.listen.port}`, dns: cfg.dns.port ? `${cfg.dns.host}:${cfg.dns.port}` : 'off', allowFrom: [...cfg.allowFrom], connectPorts: [...cfg.connectPorts], httpPorts: [...cfg.httpPorts], httpMethods: [...cfg.httpMethods], denyExtra: cfg.denyCidrs.map((x) => x.text), wanSelf: cfg.wanSelf.enabled, node: process.version })

  const shutdown = (sig) => { log({ stopping: sig }); printStats(true); server.close(); setTimeout(() => process.exit(0), 300).unref() }
  process.on('SIGTERM', () => shutdown('SIGTERM'))
  process.on('SIGINT', () => shutdown('SIGINT'))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
