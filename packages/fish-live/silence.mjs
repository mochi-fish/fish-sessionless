import { chmodSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { qrSvg } from './qr.mjs'

// B 站直播间真正的禁言：用主播自己的号，走网页的接口（没有公开文档，B 站改了就会失效）。
// 主人在控制台上扫码登录。登录信息能动整个号，所以只存在本机、只发给下面这几个地址，状态、报错和场记里都不带。

const HOSTS = { passport: 'https://passport.bilibili.com', live: 'https://api.live.bilibili.com', api: 'https://api.bilibili.com' }
const AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'
const COOKIES = ['SESSDATA', 'bili_jct', 'DedeUserID', 'DedeUserID__ckMd5', 'sid', 'buvid3']
const TIMING = { pollMs: 2000, qrMs: 180_000, lookMs: 5000 }

class Refused extends Error {
  constructor(message, code) { super(message); this.code = code }
}

const cookiesOf = headers => Object.fromEntries(headers.getSetCookie()
  .map(line => /^\s*([^=;]+)=([^;]*)/.exec(line)?.slice(1) ?? [])
  .filter(([name, value]) => COOKIES.includes(name) && value))

export function createSilencer({ directory, hosts, timing }) {
  const at = { ...HOSTS, ...hosts }
  const t = { ...TIMING, ...timing }
  const file = join(directory, 'bili-login.json')
  let login // { cookies, uid, name, room }
  try { login = JSON.parse(readFileSync(file, 'utf8')) } catch { /* 没登录过，或者文件坏了：重新扫 */ }
  let error
  let scan // 正在扫的码：{ status: waiting | scanned, svg, abort }
  let uids = new Map() // 名字 → uid，最近的在后面
  let looking // 正在查的那一次
  let looked = 0

  async function call(url, { form, cookies = login?.cookies } = {}) {
    let res
    try {
      res = await fetch(url, {
        method: form ? 'POST' : 'GET', body: form && new URLSearchParams(form), redirect: 'error', signal: AbortSignal.timeout(10_000),
        headers: {
          accept: 'application/json', 'user-agent': AGENT, origin: 'https://live.bilibili.com', referer: 'https://live.bilibili.com/',
          ...cookies && { cookie: Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ') },
        },
      })
    } catch { throw new Refused('连不上 B 站') }
    const body = await res.json().catch(() => undefined)
    if (typeof body?.code !== 'number') throw new Refused('B 站回了 ' + res.status)
    if (body.code === -101) { error = '登录过期了，要重新扫码。'; throw new Refused('主播号的登录过期了，要主人重新扫码', -101) }
    if (body.code !== 0) throw new Refused(`B 站说：${String(body.message ?? body.msg).slice(0, 100)}（${body.code}）`, body.code)
    return { data: body.data, headers: res.headers }
  }

  /** 扫成了：看看是谁、是哪个直播间，再存 */
  async function settle(cookies) {
    if (!cookies.SESSDATA || !cookies.bili_jct) throw new Refused('B 站没给全登录信息，再扫一次')
    const { data: me } = await call(at.api + '/x/web-interface/nav', { cookies })
    const { data } = await call(`${at.live}/room/v1/Room/getRoomInfoOld?mid=${Number(me.mid)}`, { cookies })
    if (!data?.roomid) throw new Refused(`${me.uname} 没有直播间，要用主播号扫`)
    return { cookies, uid: Number(me.mid), name: String(me.uname), room: Number(data.roomid) }
  }

  async function follow(key, mine) {
    const { signal } = mine.abort
    const until = Date.now() + t.qrMs
    try {
      for (;;) {
        await delay(t.pollMs, undefined, { signal })
        if (Date.now() > until) throw new Refused('二维码过期了，再点一次扫码')
        let reply
        try { reply = await call(`${at.passport}/x/passport-login/web/qrcode/poll?qrcode_key=${encodeURIComponent(key)}`, { cookies: null }) } catch { continue } // 偶尔问不到，接着问
        const { code } = reply.data
        if (code === 86038) throw new Refused('二维码过期了，再点一次扫码')
        if (code === 86090) mine.status = 'scanned'
        if (code !== 0) continue
        const got = await settle(cookiesOf(reply.headers))
        signal.throwIfAborted()
        writeFileSync(file, JSON.stringify(got), { mode: 0o600 })
        chmodSync(file, 0o600)
        login = got
        uids = new Map()
        looking = undefined
        error = undefined
        return
      }
    } catch (err) {
      if (!signal.aborted) error = '没登录成：' + (err instanceof Refused ? err.message : 'B 站回的东西看不懂') + '。'
    } finally {
      if (scan === mine) scan = undefined
    }
  }

  function remember(name, uid) {
    if (!name || !(uid > 0)) return
    uids.delete(name)
    uids.set(name, uid)
    if (uids.size > 1000) uids.delete(uids.keys().next().value)
  }
  /** 要登录着才能调。看一眼直播间最近的十来条弹幕，记下谁是哪个 uid。开放平台只给 open_id，这里才有 uid */
  function look() {
    looked = Date.now()
    const mine = login
    return looking ??= call(`${at.live}/xlive/web-room/v1/dM/gethistory?roomid=${login.room}`)
      .then(({ data }) => { if (login === mine) for (const m of [...data?.admin ?? [], ...data?.room ?? []]) remember(m.nickname, Number(m.uid)) })
      .finally(() => { if (login === mine) looking = undefined })
  }
  async function uidOf(name) {
    if (!uids.has(name)) await look().catch(err => { if (err.code === -101) throw err })
    if (!uids.has(name)) {
      // 弹幕已经翻过去了：按名字搜。B 站的名字不重复，一字不差才算
      const { data } = await call(`${at.api}/x/web-interface/search/type?search_type=bili_user&keyword=${encodeURIComponent(name)}`)
        .catch(err => { throw err.code === -101 ? err : new Refused(`没查到这个人的 uid（${err.message}）`) })
      const hit = data?.result?.find?.(u => u.uname === name)
      if (hit) remember(name, Number(hit.mid))
    }
    if (!uids.has(name)) throw new Refused('没查到这个人的 uid')
    return uids.get(name)
  }
  async function change(action, form) {
    if (!login) throw new Refused('主播号没登录')
    const csrf = login.cookies.bili_jct
    await call(`${at.live}/xlive/web-ucenter/v1/banned/${action}`, { form: { room_id: login.room, ...form, csrf_token: csrf, csrf } })
  }

  return {
    get ready() { return login !== undefined },
    state: () => ({ name: login?.name, room: login?.room, known: uids.size, error, scan: scan && { status: scan.status, svg: scan.svg } }),
    async scan() {
      scan?.abort.abort()
      const mine = scan = { status: 'waiting', svg: undefined, abort: new AbortController() }
      error = undefined
      try {
        const { data } = await call(at.passport + '/x/passport-login/web/qrcode/generate', { cookies: null })
        if (scan !== mine) return
        mine.svg = qrSvg(data.url)
        follow(data.qrcode_key, mine)
      } catch (err) {
        if (scan === mine) scan = undefined
        throw new Error('没拿到二维码：' + (err instanceof Refused ? err.message : 'B 站回的东西看不懂') + '。')
      }
    },
    cancel() { scan?.abort.abort(); scan = undefined },
    forget() {
      this.cancel()
      login = error = undefined
      uids = new Map()
      looking = undefined
      rmSync(file, { force: true })
    },
    /** 直播间有人说话了。还不认识就去查，免得等要禁言时弹幕已经翻过去了 */
    heard(name) {
      if (login && !error && !uids.has(name) && Date.now() - looked >= t.lookMs) look().catch(() => {})
    },
    /** 禁言到这场直播结束，返回 uid */
    async mute(name) {
      if (!login) throw new Refused('主播号没登录')
      const uid = await uidOf(name)
      await change('AddSilentUser', { tuid: uid, mobile_app: 'web', type: 2, hour: 0 })
      return uid
    },
    async unmute(uid) { await change('DelSilentUser', { tuid: uid }) },
  }
}
