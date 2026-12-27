import { timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { browse } from './services.mjs'

const page = name => readFileSync(new URL('./ui/' + name, import.meta.url))
const HTML = {
  'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'",
}
// 画 Live2D 的组件要现编代码、用 blob 图片
const STAGE = {
  ...HTML,
  'content-security-policy': "default-src 'none'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; connect-src 'self' blob: data:; img-src 'self' blob: data:; worker-src blob:; base-uri 'none'; form-action 'none'",
}
const PRIVATE = {
  ...HTML,
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; media-src 'self'; img-src 'self' data:; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
}
/** 控制台自己的脚本和样式 */
const ASSET = /^console\/([a-z]+)\.(js|css)$/

function json(res, code, body) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}
const same = (a, b) => {
  const [x, y] = [Buffer.from(a), Buffer.from(b)]
  return x.length === y.length && timingSafeEqual(x, y)
}

/** 读 JSON 对象。不对就自己回错误，返回 undefined。 */
async function readJson(req, res) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'])) return json(res, 415, { error: '请使用 JSON。' })
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 65_536) return json(res, 413, { error: '请求过长。' })
    chunks.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) ?? {} } catch { return json(res, 400, { error: '无法读取提交的数据。' }) }
}

/** /fish-live/stage/<钥匙>/…：页面、事件流、声音、念完了的回执。 */
export function stageHandler(show) {
  return async (req, res) => {
    const url = new URL(req.url, 'http://stage')
    const [key = '', what = '', id = '', ...more] = url.pathname.slice('/fish-live/stage/'.length).split('/')
    if (!same(key, show.key)) return json(res, 404, { error: '没有这个页面。' })
    if (req.method === 'GET' && what === '') {
      res.writeHead(200, STAGE)
      return res.end(page('stage.html'))
    }
    if (req.method === 'GET' && ['live2d.js', 'backdrop.js', 'lib', 'model'].includes(what)) {
      let path
      try { path = decodeURIComponent([id, ...more].join('/')) } catch { /* 当没有 */ }
      const found = what.endsWith('.js') ? { type: 'text/javascript; charset=utf-8', body: page(what) } : what === 'lib' ? show.lib(path) : path && show.asset(path)
      if (!found) return json(res, 404, { error: '没有这个文件。' })
      res.writeHead(200, { 'content-type': found.type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
      return res.end(found.body)
    }
    if (req.method === 'GET' && what === 'events') {
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' })
      const leave = show.join((type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`), url.searchParams.has('preview'))
      const beat = setInterval(() => res.write(': \n\n'), 15_000)
      res.on('close', () => { clearInterval(beat); leave() })
      return
    }
    if (req.method === 'GET' && what === 'audio') {
      const line = show.line(id)
      if (!line) return json(res, 404, { error: '这句已经过去了。' })
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' })
      for (let i = 0; !res.destroyed; i++) {
        while (i >= line.chunks.length && !line.done) await line.next
        if (i >= line.chunks.length) break
        res.write(line.chunks[i])
      }
      return res.end()
    }
    if (req.method === 'POST' && what === 'ended') {
      show.ended(id)
      return json(res, 200, {})
    }
    json(res, 404, { error: '没有这个页面。' })
  }
}

/** /fish-live/relay/<钥匙>：弹幕姬插件把弹幕送到这里。只收，什么也不给。 */
export function relayHandler(show) {
  return async (req, res) => {
    const { pathname } = new URL(req.url, 'http://relay')
    if (!same(pathname.slice('/fish-live/relay/'.length), show.relayKey) || req.method !== 'POST') return json(res, 404, { error: '没有这个页面。' })
    const body = await readJson(req, res)
    if (!body) return
    show.relayed(body)
    json(res, 200, {})
  }
}

/** /fish-live/panel：只有登录了的主人能用。只读的几样用 GET，参数写在网址里。 */
export function panelHandler(show, services, port) {
  const state = () => ({ ...show.state(), services: services?.state() })
  const actions = {
    'service-start': body => { services.start(body.id); return state() },
    'service-stop': async body => { await services.stop(body.id); return state() },
    'service-all': () => { services.startAll(); return state() },
    // 桌面版的窗口打不开这个网页，交给系统的浏览器。钥匙不经过设置页
    browse: async () => {
      if (!port) throw new Error('要先在配置里写 port。')
      await browse(`http://127.0.0.1:${port}/fish-live/control/${show.controlKey}/`)
      return {}
    },
    start: body => show.start(body),
    draft: body => show.draft(body.handoff, body.sheet),
    stop: () => show.stop(),
    mute: () => show.mute(),
    resume: () => show.resume(),
    cue: body => show.cue(String(body.name)),
    play: body => show.play(body.on === true, body.game === undefined ? undefined : String(body.game)),
    order: body => show.order(String(body.text ?? '')),
    layout: body => show.arrange(body),
    demo: body => show.setDemo(body.on === true),
    event: body => ({ taken: show.take(body, true) }),
    segment: body => show.segment(body.to),
    rundown: body => show.saveRundown(body.list),
    tell: body => show.tell(body.text),
    speak: body => show.speak(body.text),
    wrap: body => show.wrapUp(body.on === true),
    unblock: body => show.unblock(body.user),
    'silencer-scan': async () => { await show.silencer.scan(); return show.state() },
    'silencer-cancel': () => { show.silencer.cancel(); return show.state() },
    'silencer-forget': () => { show.silencer.forget(); return show.state() },
    price: body => show.setPrice(body),
    rename: async body => { await show.archive.rename(body.show, body.title); return {} },
    'bili-save': body => { show.bili.save(body); return show.state() },
    'bili-clear': () => { show.bili.clear(); return show.state() },
    'bili-connect': () => { show.bili.connect(); return show.state() },
    'bili-disconnect': async () => { await show.bili.disconnect(); return show.state() },
  }
  const num = v => v === null ? undefined : Math.max(0, Math.floor(Number(v)) || 0)
  const reads = {
    state,
    shows: () => show.archive.list(),
    feed: q => show.archive.feed(q.get('show'), { after: num(q.get('after')), before: num(q.get('before')), around: num(q.get('around')), time: q.get('time') ?? undefined }),
    find: q => show.archive.find(q.get('show'), q.get('q')),
    review: q => show.archive.review(q.get('show')),
    sounds: q => show.archive.sounds(q.get('show')),
    viewers: () => show.archive.viewers(),
    usage: () => show.archive.usage(),
  }
  return async (req, res, peer) => {
    if (!peer || peer.signal?.aborted !== false || peer.principal?.kind !== 'owner') return json(res, 403, { error: '仅 DSH 主人可用。' })
    const url = new URL(req.url, 'http://panel')
    const action = url.pathname.slice('/fish-live/panel/'.length)
    if (req.method === 'GET' && action === '') {
      res.writeHead(200, PRIVATE)
      return res.end(page('panel.html'))
    }
    if (req.method === 'GET' && Object.hasOwn(reads, action)) {
      try { return json(res, 200, await reads[action](url.searchParams)) } catch (err) { return json(res, 400, { error: err.message }) }
    }
    if (req.method === 'GET' && action === 'sound') {
      const body = await show.archive.sound(url.searchParams.get('show'), url.searchParams.get('n')).catch(() => undefined)
      if (!body) return json(res, 404, { error: '这句没有录音。' })
      res.writeHead(200, { 'content-type': 'audio/wav', 'content-length': body.length, 'cache-control': 'no-store' })
      return res.end(body)
    }
    const [, name, ext] = ASSET.exec(action) ?? []
    if (req.method === 'GET' && name && existsSync(new URL(`./ui/${action}`, import.meta.url))) {
      res.writeHead(200, { 'content-type': (ext === 'js' ? 'text/javascript' : 'text/css') + '; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
      return res.end(page(action))
    }
    if (req.method !== 'POST' || !Object.hasOwn(actions, action)) return json(res, 404, { error: '没有这个操作。' })
    const { origin, host } = req.headers
    if (origin && !['http://' + host, 'https://' + host].includes(origin)) return json(res, 403, { error: '只接受同源请求。' })
    const body = await readJson(req, res)
    if (!body) return
    try { json(res, 200, await actions[action](body)) } catch (err) { json(res, 400, { error: err.message }) }
  }
}

const OWNER = { signal: { aborted: false }, principal: { kind: 'owner' } }
/**
 * 自己开一个只在本机的端口，三个页面都靠钥匙认。
 * 桌面版的 DSH 每次开的端口不一样，浏览器也登录不了；这样 OBS 和弹幕姬里填的网址不用改。
 */
export function serve(show, port, warn, services) {
  const [stage, relay, panel] = [stageHandler(show), relayHandler(show), panelHandler(show, services, port)]
  const control = '/fish-live/control/'
  const server = createServer((req, res) => {
    const { url } = req
    const [key] = url.slice(control.length).split(/[/?]/)
    const handle = url.startsWith('/fish-live/stage/') ? stage : url.startsWith('/fish-live/relay/') ? relay : undefined
    let done
    if (handle) done = handle(req, res)
    else if (url.startsWith(control) && same(key, show.controlKey)) {
      req.url = '/fish-live/panel/' + url.slice(control.length + key.length).replace(/^\//, '')
      done = panel(req, res, OWNER)
    } else return json(res, 404, { error: '没有这个页面。' })
    done.catch(() => { if (!res.headersSent) json(res, 500, { error: '出错了。' }); else res.destroy() })
  })
  server.on('error', err => warn(`fish-live：${port} 端口开不了：${err.code}`))
  server.listen(port, '127.0.0.1')
  return () => { server.closeAllConnections(); server.close() }
}
