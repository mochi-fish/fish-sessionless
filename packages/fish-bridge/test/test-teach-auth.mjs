// 教学模式面板的接口 /api/fish-bridge/teach（见 docs/zh/bridge/teach-panel.md「审批面板」）：路由写 auth 'required'；handler 认宿主交来的 peer（主人、没断开才放），
// 没交 peer 时找 connection.admit(req) 认一遍；都拿不到 = 503（失败即关）。之后再认本机同源。功能开关 teach 关着时不挂。
import { EventEmitter } from 'node:events'
import { join } from 'node:path'
import { done, identity, mount, ok, scratch } from './_harness.mjs'

const tmp = scratch('teach')
const PREFIX = '/api/fish-bridge/teach'

const fakeReq = ({ method = 'GET', path = '/state', headers = {}, body } = {}) => {
  const req = new EventEmitter()
  Object.assign(req, { method, url: PREFIX + path, headers: { host: '127.0.0.1:3080', ...headers }, socket: {} })
  req.destroy = () => {}
  if (body !== undefined) setImmediate(() => { req.emit('data', Buffer.from(JSON.stringify(body))); req.emit('end') })
  else setImmediate(() => req.emit('end'))
  return req
}
const fakeRes = () => {
  let finish
  const res = { code: 0, body: null, done: new Promise((r) => { finish = r }) }
  res.writeHead = (code) => { res.code = code }
  res.end = (b) => { try { res.body = JSON.parse(String(b)) } catch { res.body = String(b) } finish() }
  return res
}
const live = () => ({ signal: { aborted: false }, principal: { kind: 'owner' } })
const hit = async (route, peer, opts) => {
  const res = fakeRes()
  await route.handler(fakeReq(opts), res, peer)
  await res.done
  return res
}
const webServerWith = ({ connection } = {}) => {
  const routes = []
  const inner = { webServer: { register: (r) => { routes.push(r); return () => {} } }, effect: (fn) => fn(), get: (n) => (n === 'connection' ? connection : undefined) }
  return { inner, routes }
}

// 1) 开关关着：不挂
{
  const w = webServerWith()
  await mount({ tmp: join(tmp, 'off'), identity: await identity(), webServer: w.inner })
  ok(w.routes.length === 0, 't1 teach 开关关着：接口不挂')
}

// 2) 开着：挂在 /api/fish-bridge/teach，auth 'required'
const w = webServerWith()
const m = await mount({ tmp: join(tmp, 'on'), identity: await identity({ features: { teach: true } }), webServer: w.inner })
const route = w.routes[0]
ok(w.routes.length === 1 && route.path === PREFIX && route.auth === 'required' && route.kind === 'prefix', 't2 挂在 /api/fish-bridge/teach，auth required')

let r = await hit(route, live())
ok(r.code === 200 && r.body?.ok === true && r.body?.on === false && Array.isArray(r.body?.items), 't3 宿主交来主人的 peer：/state 200')
r = await hit(route, { signal: { aborted: false }, principal: { kind: 'guest' } })
ok(r.code === 403, 't4 peer 不是主人：403')
r = await hit(route, { signal: { aborted: true }, principal: { kind: 'owner' } })
ok(r.code === 401, 't5 peer 已经断开：401')
r = await hit(route, { principal: { kind: 'owner' } })
ok(r.code === 503, 't6 peer 形状不对（没有 signal）：503')
r = await hit(route, null)
ok(r.code === 503, 't7 peer 是 null：503')

// 没交 peer：宿主的 connection.admit 再认一遍；没有 admit = 503
r = await hit(route, undefined)
ok(r.code === 503, 't8 没交 peer、找不到 connection.admit：503')
const st = await m.readStatus()
ok(st.teach?.auth === 'none' && st.teach?.authDenied >= 5, 't9 status.teach 记了走哪一道、拒了几次')

// 同源：主人的 peer 也只收本机同源
r = await hit(route, live(), { headers: { origin: 'http://elsewhere.example' } })
ok(r.code === 403, 't10 跨源：403')
r = await hit(route, live(), { headers: { host: 'example.org' } })
ok(r.code === 403, 't11 host 不是本机：403')
r = await hit(route, live(), { path: '/nope' })
ok(r.code === 404, 't12 没有的路径：404')

// 开关教学模式：写进状态目录
r = await hit(route, live(), { method: 'POST', path: '/mode', body: { on: true } })
ok(r.code === 200 && r.body?.on === true, 't13 POST /mode 打开')
r = await hit(route, live())
ok(r.body?.on === true, 't14 /state 读到开着')
r = await hit(route, live(), { method: 'POST', path: '/mode', body: { on: 'yes' } })
ok(r.code === 400, 't15 on 不是布尔：400')

// 3) 宿主没交 peer、有 connection.admit
const peers = []
const admitWith = (verdict) => ({ admit: (req) => { peers.push(req); if (verdict === 'throw') throw new Error('x'); return verdict } })
for (const [name, verdict, want] of [
  ['owner', { peer: live() }, 200],
  ['guest', { peer: { signal: { aborted: false }, principal: { kind: 'guest' } } }, 403],
  ['rej401', { rejection: 401 }, 401],
  ['rej-odd', { rejection: 418 }, 503],
  ['throws', 'throw', 503],
  ['null', null, 503],
]) {
  const w2 = webServerWith({ connection: admitWith(verdict) })
  await mount({ tmp: join(tmp, `admit-${name}`), identity: await identity({ features: { teach: true } }), webServer: w2.inner })
  const rr = await hit(w2.routes[0], undefined)
  ok(rr.code === want, `t16-${name} 没交 peer、connection.admit 回 ${name}：${want}（${rr.code}）`)
}
ok(peers.length >= 5 && typeof peers[0].url === 'string' && peers[0].method === 'GET' && peers[0].headers?.host === '127.0.0.1:3080', 't17 admit 拿到 headers / method / url')

// 4) webServer 比桥晚到（提供它的插件后加载）：照样挂上
{
  const routes = []
  const late = await mount({ tmp: join(tmp, 'late'), identity: await identity({ features: { teach: true } }) })
  ok(routes.length === 0, 't18 webServer 还没有：先不挂')
  late.provide('webServer', { webServer: { register: (x) => { routes.push(x); return () => {} } }, effect: (fn) => fn() })
  ok(routes.length === 1 && routes[0].path === PREFIX, 't19 webServer 后到：挂上了')
}

done(tmp)
