// OneBot 容器的健康检查（本仓库写的，不是 SnowLuma 自带的）：
//   1. data/config 里正好一份 onebot_<号>.json（登录以后才有；不写死号）；
//   2. 按那份配置里开着的 HTTP 服务调 get_status（带 access token），要 status ok、online、good 都对；
//   3. 配置里开着的每个 WebSocket 服务端口都在听。
// 只打印一句结论，不打印号、口令、返回的内容。
'use strict'
const fs = require('node:fs')
const net = require('node:net')
const path = require('node:path')

const CONFIG_DIR = process.env.ONEBOT_CONFIG_DIR || '/app/data/config'

function pickConfig () {
  const names = fs.readdirSync(CONFIG_DIR).filter((n) => /^onebot_\d+\.json$/.test(n))
  if (names.length !== 1) throw new Error('want exactly one account config')
  return JSON.parse(fs.readFileSync(path.join(CONFIG_DIR, names[0]), 'utf8'))
}

function portOpen (port) {
  return new Promise((resolve, reject) => {
    const s = net.connect({ host: '127.0.0.1', port })
    const t = setTimeout(() => { s.destroy(); reject(new Error('timeout')) }, 2000)
    s.once('connect', () => { clearTimeout(t); s.destroy(); resolve() })
    s.once('error', (e) => { clearTimeout(t); reject(e) })
  })
}

async function main () {
  const cfg = pickConfig()
  const nets = cfg.networks || {}
  const httpSrv = (nets.httpServers || []).find((s) => s && s.enabled !== false)
  if (!httpSrv || !Number.isInteger(httpSrv.port)) throw new Error('no http server')
  const base = 'http://127.0.0.1:' + httpSrv.port + String(httpSrv.path || '/').replace(/\/$/, '')
  const headers = httpSrv.accessToken ? { authorization: 'Bearer ' + httpSrv.accessToken } : {}
  const r = await fetch(base + '/get_status', { headers, signal: AbortSignal.timeout(4000) })
  if (!r.ok) throw new Error('http ' + r.status)
  const body = await r.json()
  if (body.status !== 'ok' || !body.data || body.data.online !== true || body.data.good !== true) throw new Error('not online')
  for (const ws of (nets.wsServers || []).filter((s) => s && s.enabled !== false)) await portOpen(ws.port)
  console.log('onebot ok')
}

main().catch(() => {
  console.error('onebot not ready (login, OneBot config or logs)')
  process.exitCode = 1
})
