// jail.sh 的门。小间有自己的一套网络，连不上本机开着的服务，也连不上局域网，要出门只能过这里，只放行写明的几台。
// 外头：听一个 unix 套接字，替里头连出去。里头：本机口子接到那个套接字上，命令从环境变量里认得它是代理。
import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createServer as listen, connect } from 'node:net'
import { constants, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HOSTS = 'registry.npmjs.org,api.deepseek.com'
// 里头的终端翻得到每个进程的环境变量，所以只带这几样进去，别的（多半有令牌）留在外面
const ENV = /^(PATH|HOME|USER|LOGNAME|TERM|TZ|LANG|LC_\w+|npm_config_registry)$/
const leave = (code, signal) => process.exit(signal ? 128 + constants.signals[signal] : code)
// 好好说完的让 pipe 自己收尾，立刻掐断会丢掉还没发完的一截
const join2 = (a, b) => { for (const [x, y] of [[a, b], [b, a]]) { x.on('error', () => y.destroy()); x.on('close', () => x.readableEnded || y.destroy()); x.pipe(y) } }

if (process.argv[2] === 'in') inside(process.argv.slice(3))
else outside(process.argv.slice(2))

function outside([jail, ...args]) {
  const allowed = new Set((process.env.JAIL_HOSTS || HOSTS).split(',').map((h) => h.trim()).filter(Boolean).map((h) => /:\d+$/.test(h) ? h : `${h}:443`))
  const dir = mkdtempSync(join(tmpdir(), 'jail-'))
  process.on('exit', () => rmSync(dir, { recursive: true, force: true }))
  copyFileSync(fileURLToPath(import.meta.url), join(dir, 'door.mjs'))
  writeFileSync(join(dir, 'node'), '')
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => ENV.test(k)))
  // 公司那种会拆开重签的代理，证书也要带进去
  for (const k of ['NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE']) if (existsSync(process.env[k] ?? '')) { copyFileSync(process.env[k], join(dir, k)); env[k] = `/door/${k}` }
  let life
  const refused = new Set()
  const door = createServer((_, res) => res.writeHead(405).end()).on('connect', (req, sock, head) => {
    sock.on('error', () => {})
    if (req.url === 'life') return void (life = sock)
    if (!allowed.has(req.url)) {
      if (refused.size < 50 && !refused.has(req.url)) console.error(`小间：不放行 ${req.url}`)
      refused.add(req.url)
      return sock.end('HTTP/1.1 403 Forbidden\r\n\r\n')
    }
    const colon = req.url.lastIndexOf(':'), host = req.url.slice(0, colon)
    // 这台机器自己也要走代理的，照它的环境变量走
    const mine = (k) => process.env[k] || process.env[k.toLowerCase()] || ''
    const direct = mine('NO_PROXY').split(',').some((h) => h.trim() === '*' || h.trim() === host)
    const via = !direct && mine('HTTPS_PROXY') && new URL(mine('HTTPS_PROXY'))
    const up = via ? connect(Number(via.port) || 80, via.hostname) : connect(Number(req.url.slice(colon + 1)), host)
    up.once('error', () => sock.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'))
    up.once('connect', () => {
      if (via) up.write(`CONNECT ${req.url} HTTP/1.1\r\nHost: ${req.url}\r\n${via.username ? `Proxy-Authorization: Basic ${Buffer.from(`${decodeURIComponent(via.username)}:${decodeURIComponent(via.password)}`).toString('base64')}\r\n` : ''}\r\n`)
      else sock.write('HTTP/1.1 200 OK\r\n\r\n')
      if (head.length) up.write(head)
      join2(sock, up)
    })
  })
  door.listen(join(dir, 'sock'), () => {
    const child = spawn('sh', [jail, ...args], { stdio: 'inherit', env: { ...env, JAIL_DOOR: dir, JAIL_NODE: process.execPath } })
    child.on('exit', leave)
    // Ctrl-C 终端会发给里外每一个，这里只等着；kill 只到得了这里，转进去
    process.on('SIGINT', () => {})
    for (const s of ['SIGTERM', 'SIGHUP']) process.on(s, () => life ? life.write(s) : child.kill(s))
  })
}

function inside([cmd, ...args]) {
  const sock = '/door/sock'
  const life = connect(sock)
  life.on('error', () => {}).write('CONNECT life HTTP/1.1\r\nHost: life\r\n\r\n')
  const port = listen((c) => join2(c, connect(sock))).listen(0, '127.0.0.1', () => {
    const { JAIL_DOOR, JAIL_NODE, ...env } = process.env
    const url = `http://127.0.0.1:${port.address().port}`
    const child = spawn(cmd, args, { stdio: 'inherit', env: { ...env, HTTPS_PROXY: url, https_proxy: url, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost', NODE_USE_ENV_PROXY: '1' } })
    child.on('error', (e) => { console.error(`小间里跑不起来：${e.message}`); process.exit(127) })
    child.on('exit', leave)
    process.on('SIGINT', () => {})
    life.on('data', (d) => child.kill(String(d)))
    // 外头的门没了，里头也别接着跑
    life.on('close', () => { child.kill('SIGTERM'); setTimeout(() => process.exit(1), 10_000).unref() })
  })
}
