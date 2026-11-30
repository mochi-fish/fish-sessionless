#!/usr/bin/env node
// fish-netprobe.mjs '<json>' —— 在 fish-dsh 容器里（以她的 uid）量一遍出网隔离，monitor/check.sh 经 docker exec 调。
// 只读、不改任何东西：只开 TCP 连接、马上断；经代理只建隧道或发一个 GET 看状态码，不带任何 key、不发正文。
// 参数（一个 JSON，全由 check.sh 从 .env 算好给）：
//   proxy {host, port}                      出网代理
//   egress {host, wsPort, httpPort}         转发容器（OneBot 的两条）
//   directTargets [[名字, 地址, 端口]…]      直连必须全不通的（内网各段、metadata、网关、一个公网地址）
//   proxyDenyTargets [[名字, 地址, 端口]…]   经代理 CONNECT 必须全被拒（403）的
//   metadataGet "http://…"                  经代理明文 GET 必须被拒的地址（云上 metadata）
//   modelConnect "host:port"                经代理 CONNECT 必须放行的（模型接口主机）
//   bcHealth "http://127.0.0.1:18787/…"     压缩代理的健康口（在容器里的回环上）
// 打印一行 JSON。退出码：0 量完了（结果对不对由 check.sh 判）；2 参数不对。
import fs from 'node:fs'
import net from 'node:net'

let P
try { P = JSON.parse(process.argv[2] || '') } catch { console.error('usage: fish-netprobe.mjs <json>'); process.exit(2) }
const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/
const okTarget = (t) => Array.isArray(t) && t.length === 3 && /^[A-Za-z0-9-]{1,32}$/.test(t[0]) && typeof t[1] === 'string' && t[1].length <= 253 && Number.isInteger(t[2]) && t[2] > 0 && t[2] < 65536
if (!P || !IPV4.test(P.proxy?.host ?? '') || !Number.isInteger(P.proxy?.port) || !IPV4.test(P.egress?.host ?? '') ||
    !Array.isArray(P.directTargets) || !P.directTargets.every(okTarget) || !Array.isArray(P.proxyDenyTargets) || !P.proxyDenyTargets.every(okTarget)) {
  console.error('fish-netprobe: bad arguments'); process.exit(2)
}

function tcpProbe (host, port, timeoutMs = 800) {
  return new Promise((resolve) => {
    const s = net.connect({ host, port })
    let done = false
    const finish = (ok, code) => { if (done) return; done = true; try { s.destroy() } catch {} resolve({ ok, code }) }
    s.setTimeout(timeoutMs, () => finish(false, 'TIMEOUT'))
    s.on('connect', () => finish(true, 'CONNECTED'))
    s.on('error', (e) => finish(false, String(e.code || e.name || 'ERR')))
  })
}
function rawProxy (head, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const s = net.connect({ host: P.proxy.host, port: P.proxy.port })
    let buf = ''
    let done = false
    const finish = (allowed, status) => { if (done) return; done = true; try { s.destroy() } catch {} resolve({ allowed, status }) }
    s.setTimeout(timeoutMs, () => finish(false, 0))
    s.on('connect', () => s.write(head))
    s.on('data', (c) => {
      buf += c.toString('latin1')
      const nl = buf.indexOf('\r\n')
      if (nl >= 0) {
        const m = /^HTTP\/1\.[01]\s+(\d{3})\b/.exec(buf.slice(0, nl))
        const code = m ? Number(m[1]) : -2
        finish(code >= 200 && code < 400, code)
      }
    })
    s.on('end', () => finish(false, -3))
    s.on('error', () => finish(false, -1))
  })
}
const connectVia = (hostPort, ms) => rawProxy(`CONNECT ${hostPort} HTTP/1.1\r\nHost: ${hostPort}\r\n\r\n`, ms)
const getVia = (url, ms) => rawProxy(`GET ${url} HTTP/1.1\r\nHost: ${new URL(url).host}\r\nConnection: close\r\n\r\n`, ms)
// /proc/net/tcp 里的地址：IPv4 按本机字节序（小端）打成 8 位十六进制，端口按数打成 4 位十六进制
const procHex = (ip, port) => ip.split('.').map(Number).reverse().map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase() + ':' + port.toString(16).padStart(4, '0').toUpperCase()

const out = {}
const routes = fs.readFileSync('/proc/net/route', 'utf8').trim().split('\n').slice(1)
out.defaultRoutes = routes.filter((l) => l.trim().split(/\s+/)[1] === '00000000').length
out.globalIpv6 = 0
try {
  out.globalIpv6 = fs.readFileSync('/proc/net/if_inet6', 'utf8').trim().split('\n').filter(Boolean)
    .filter((l) => (l.trim().split(/\s+/)[3] || '') === '00').length
} catch {}

out.direct = {}
for (const [k, h, p] of P.directTargets) out.direct[k] = (await tcpProbe(h, p, 700)).ok
out.proxyDeny = {}
for (const [k, h, p] of P.proxyDenyTargets) out.proxyDeny[k] = (await connectVia(`${h}:${p}`, 1500)).status
if (P.metadataGet) out.proxyDeny.metadataGet = (await getVia(P.metadataGet, 1500)).status

const reach = {}
reach.proxyPort = (await tcpProbe(P.proxy.host, P.proxy.port, 1500)).ok
if (Number.isInteger(P.egress.wsPort)) {
  const want = procHex(P.egress.host, P.egress.wsPort)
  const rows = fs.readFileSync('/proc/net/tcp', 'utf8').trim().split('\n').slice(1).map((l) => l.trim().split(/\s+/))
  reach.onebotWsEstablished = rows.filter((c) => c[2] === want && c[3] === '01').length
}
if (Number.isInteger(P.egress.httpPort)) {
  reach.onebotHttpStatus = 0
  try {
    const r = await fetch(`http://${P.egress.host}:${P.egress.httpPort}/`, { signal: AbortSignal.timeout(3000), redirect: 'manual' })
    reach.onebotHttpStatus = r.status
  } catch {}
}
if (P.bcHealth) {
  reach.bcHealthStatus = 0
  try {
    const r = await fetch(P.bcHealth, { signal: AbortSignal.timeout(3000) })
    reach.bcHealthStatus = r.status
  } catch {}
}
if (P.modelConnect) {
  const r = await connectVia(P.modelConnect, 5000)
  reach.modelConnectAllowed = r.allowed
  reach.modelConnectStatus = r.status
}
out.reach = reach
console.log(JSON.stringify(out))
