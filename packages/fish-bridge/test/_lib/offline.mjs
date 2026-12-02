// 测试的断网护栏（test-bridge-suite.mjs 给每个用例经 --import 预加载）：只放行回环地址。
// 全局 fetch、net / tls 直连（node:http、https、ws 都走它）、node:dns 的 lookup（桥第 59 条解析网址里的名字走 dns.promises.lookup）。
// 被挡的不发出去：fetch 抛 TypeError，连接报 ECONNREFUSED，解析报 ENOTFOUND；FISH_TEST_OFFLINE_LOG=<文件> 时每次记一行（主机名，不记别的）。
// 子进程不拦（用例起的子进程同样带着这份预加载）。
import { appendFileSync } from 'node:fs'
import net from 'node:net'
import dns from 'node:dns'
import { syncBuiltinESMExports } from 'node:module'

const LOG = process.env.FISH_TEST_OFFLINE_LOG
const note = (kind, host) => { if (LOG) { try { appendFileSync(LOG, JSON.stringify({ kind, host: String(host) }) + '\n') } catch { /* 记不了就算了 */ } } }
const isLoop = (h) => {
  const s = String(h ?? '').replace(/^\[|\]$/g, '').toLowerCase()
  return s === '' || s === 'localhost' || s === '::1' || s === '0.0.0.0' || /^127\./.test(s) || /^::ffff:127\./.test(s)
}

const realFetch = globalThis.fetch
if (typeof realFetch === 'function') {
  globalThis.fetch = async function offlineFetch (input, init) {
    let host = ''
    try { host = new URL(typeof input === 'string' ? input : (input?.url ?? String(input))).hostname } catch { /* 网址不对：交给原来的 fetch 报错 */ }
    if (host === '' || isLoop(host)) return realFetch(input, init)
    note('fetch', host)
    throw new TypeError('fish-bridge test: network blocked (offline)')
  }
}

const origConnect = net.Socket.prototype.connect
net.Socket.prototype.connect = function offlineConnect (...args) {
  let o = args[0]
  if (Array.isArray(o)) o = o[0]
  let host
  if (o !== null && typeof o === 'object') {
    if ((o.port === undefined || o.port === null) && typeof o.path === 'string' && o.path !== '') return origConnect.apply(this, args) // 命名管道 / unix socket
    host = o.host ?? o.hostname ?? 'localhost'
  } else if (typeof o === 'number' || /^\d+$/.test(String(o))) {
    host = typeof args[1] === 'string' ? args[1] : 'localhost'
  } else if (typeof o === 'string') {
    return origConnect.apply(this, args) // 管道路径
  }
  if (isLoop(host)) return origConnect.apply(this, args)
  note('connect', host)
  const err = Object.assign(new Error(`fish-bridge test: network blocked (${host})`), { code: 'ECONNREFUSED' })
  process.nextTick(() => this.destroy(err))
  return this
}

const origLookup = dns.lookup
dns.lookup = function offlineLookup (hostname, options, callback) {
  if (typeof options === 'function') { callback = options; options = {} }
  if (isLoop(hostname)) return origLookup.call(this, hostname, options, callback)
  note('dns', hostname)
  const err = Object.assign(new Error(`fish-bridge test: dns blocked (${hostname})`), { code: 'ENOTFOUND' })
  process.nextTick(() => callback(err))
  return undefined
}
const origPLookup = dns.promises.lookup
dns.promises.lookup = async function offlinePLookup (hostname, options) {
  if (isLoop(hostname)) return origPLookup.call(this, hostname, options)
  note('dns', hostname)
  throw Object.assign(new Error(`fish-bridge test: dns blocked (${hostname})`), { code: 'ENOTFOUND' })
}
try { syncBuiltinESMExports() } catch { /* 老版本没有 */ }
