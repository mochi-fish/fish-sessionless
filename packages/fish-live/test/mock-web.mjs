import { createServer } from 'node:http'

// 假的 B 站网页接口：扫码、认人、最近弹幕、搜用户、禁言。

export const COOKIE = 'SESSDATA=sess; bili_jct=csrf'

export async function mockWeb(t) {
  const m = { calls: [], scan: 86101, history: [], users: [], room: 777, muted: new Set(), fail: {} }
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const c of req) body += c
    const { pathname, searchParams: q } = new URL(req.url, 'http://x')
    const form = Object.fromEntries(new URLSearchParams(body))
    m.calls.push({ path: pathname, cookie: req.headers.cookie, form, q: Object.fromEntries(q) })
    const reply = (data, code = 0, message = '0') => res.end(JSON.stringify({ code, message, data }))
    const name = pathname.split('/').at(-1)
    if (m.fail[name]) return m.fail[name] === 412 ? res.writeHead(412).end('<html>') : reply(undefined, m.fail[name], '不行')
    if (name === 'generate') return reply({ url: 'https://account.bilibili.com/h5/account-h5/auth/scan-web?qrcode_key=k1', qrcode_key: 'k1' })
    if (name === 'poll') {
      if (m.scan === 0) res.setHeader('set-cookie', ['SESSDATA=sess; Path=/; Expires=Wed, 01 Jan 2031 00:00:00 GMT', 'bili_jct=csrf; Path=/', 'other=1'])
      return reply({ code: m.scan })
    }
    if (req.headers.cookie !== COOKIE) return reply(undefined, -101, '账号未登录')
    if (name === 'nav') return reply({ isLogin: true, mid: 1, uname: '主播' })
    if (name === 'getRoomInfoOld') return reply({ roomid: q.get('mid') === '1' ? m.room : 0 })
    if (name === 'gethistory') return reply({ admin: [], room: m.history })
    if (name === 'type') return reply({ result: m.users })
    if (form.csrf !== 'csrf' || form.csrf_token !== 'csrf' || form.room_id !== '777') return reply(undefined, -111, 'csrf 校验失败')
    if (name === 'AddSilentUser') m.muted.add(form.tuid)
    if (name === 'DelSilentUser') m.muted.delete(form.tuid)
    reply({})
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  t.after(() => { server.closeAllConnections(); server.close() })
  const url = 'http://127.0.0.1:' + server.address().port
  m.hosts = { passport: url, live: url, api: url }
  m.count = name => m.calls.filter(c => c.path.endsWith(name)).length
  return m
}
