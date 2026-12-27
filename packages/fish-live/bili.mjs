import { createHash, createHmac, randomUUID } from 'node:crypto'
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { inflateSync } from 'node:zlib'

// B 站直播开放平台的长连：用身份码和应用的钥匙开一场，收弹幕、礼物、上舰、醒目留言。
// 协议参考 blivedm（MIT）。钥匙只存在本机，状态和报错里都不带。

const HOST = 'https://live-open.biliapi.com'
const FIELDS = ['code', 'appId', 'keyId', 'keySecret']
const OP = { beat: 2, beatReply: 3, message: 5, auth: 7, authReply: 8 }
const GUARD = { 1: '总督', 2: '提督', 3: '舰长' }
const TIMING = {
  appBeat: 20_000, // 场次心跳，B 站 60 秒没收到就关场
  wsBeat: 20_000,
  deadMs: 65_000, // 这么久什么都没收到，当它断了
  retryMs: 2000,
  coolMs: 5000, // 关一场再开，中间要隔一下
}

class BiliError extends Error {
  constructor(message, code) { super(message); this.code = code }
}
// 等一等可能就好的：冷却期、上一场还没关掉、场次过期、B 站自己出错。别的（钥匙、身份码不对）重试也没用
const passing = code => code === undefined || [7001, 7002, 7003].includes(code) || (code >= 5000 && code < 6000) || code <= -500

export function sign(body, { keyId, keySecret }, now = Date.now(), nonce = randomUUID()) {
  const headers = {
    'x-bili-accesskeyid': keyId,
    'x-bili-content-md5': createHash('md5').update(body).digest('hex'),
    'x-bili-signature-method': 'HMAC-SHA256',
    'x-bili-signature-nonce': nonce,
    'x-bili-signature-version': '1.0',
    'x-bili-timestamp': String(Math.floor(now / 1000)),
  }
  const text = Object.entries(headers).map(([k, v]) => k + ':' + v).join('\n')
  return { ...headers, authorization: createHmac('sha256', keySecret).update(text).digest('hex'), accept: 'application/json', 'content-type': 'application/json' }
}

export function pack(op, body = '') {
  const data = Buffer.from(body)
  const head = Buffer.alloc(16)
  head.writeUInt32BE(16 + data.length, 0)
  head.writeUInt16BE(16, 4)
  head.writeUInt16BE(1, 6)
  head.writeUInt32BE(op, 8)
  head.writeUInt32BE(1, 12)
  return Buffer.concat([head, data])
}

/** 一帧里可能有好几个包，包里还可能是压缩过的一串包。 */
export function * unpack(buf, nested = false) {
  for (let at = 0; at + 16 <= buf.length;) {
    const [size, head, ver, op] = [buf.readUInt32BE(at), buf.readUInt16BE(at + 4), buf.readUInt16BE(at + 6), buf.readUInt32BE(at + 8)]
    // 心跳回执的长度字段不准，后面也不会再跟别的包
    if (op === OP.beatReply) { yield { op }; return }
    if (head < 16 || size < head || at + size > buf.length) throw new Error('包的长度不对')
    const body = buf.subarray(at + head, at + size)
    if (ver === 2) {
      if (nested) throw new Error('压缩了两层')
      yield * unpack(inflateSync(body, { maxOutputLength: 8 << 20 }), true)
    } else yield { op, body }
    at += size
  }
}

const yuan = n => n > 0 ? { yuan: n } : {} // 礼物和大航海的价是千分之一元
/** B 站的一条消息 → 导演认得的事件。用不上的返回 undefined。 */
export function toEvent({ cmd, data }) {
  switch (cmd) {
    case 'LIVE_OPEN_PLATFORM_DM': return { kind: 'chat', user: data.uname, text: data.msg }
    case 'LIVE_OPEN_PLATFORM_SUPER_CHAT': return { kind: 'sc', user: data.uname, text: `（${data.rmb} 元）${data.message}`, ...yuan(data.rmb) }
    case 'LIVE_OPEN_PLATFORM_GUARD': return { kind: 'guard', user: data.user_info?.uname, text: `开通了${GUARD[data.guard_level] ?? '大航海'} ×${data.guard_num}${data.guard_unit ?? ''}`, ...yuan(data.price / 1000) }
    // 免费礼物会刷屏，不递
    case 'LIVE_OPEN_PLATFORM_SEND_GIFT': return data.paid ? { kind: 'gift', user: data.uname, text: `送了${data.gift_name} ×${data.gift_num}`, ...yuan((data.r_price ?? data.price) * data.gift_num / 1000) } : undefined
  }
}

/** 改名也认得出的用户编号。开放平台不给 uid，只给这个 */
const openId = ({ data }) => data?.open_id || data?.user_info?.open_id || undefined

/** 直接连的和弹幕姬转来的都从这里进：去重，翻译，交给导演。收下了返回 true。进房和点赞不递给她，只告诉 onCrowd 有几个。 */
export function createIntake(onEvent, onCrowd = () => {}) {
  let seen = []
  return message => {
    const id = message.data?.msg_id
    if (id && seen.includes(id)) return false
    const event = toEvent(message)
    const crowd = message.cmd === 'LIVE_OPEN_PLATFORM_LIVE_ROOM_ENTER' ? { enters: 1, likes: 0 }
      : message.cmd === 'LIVE_OPEN_PLATFORM_LIKE' ? { enters: 0, likes: Number(message.data?.like_count) || 1 } : undefined
    if (!event && !crowd) return false
    if (id) seen = [...seen, id].slice(-500)
    if (crowd) { onCrowd(crowd); return false }
    const who = openId(message)
    onEvent(who ? { ...event, id: who } : event)
    return true
  }
}

export function createBili({ directory, host = HOST, accept, timing }) {
  const t = { ...TIMING, ...timing }
  const keysFile = join(directory, 'bili.json')
  const gameFile = join(directory, 'bili-game') // 没来得及关的场次。不关掉，短时间内开不了新的
  let status = 'off' // off | connecting | on | waiting
  let error, room, running
  let received = 0
  let coolUntil = 0

  const load = () => existsSync(keysFile) ? JSON.parse(readFileSync(keysFile, 'utf8')) : {}
  const write = (file, text) => { writeFileSync(file, text, { mode: 0o600 }); chmodSync(file, 0o600) }

  async function api(path, data, keys) {
    const body = JSON.stringify(data)
    let res
    try {
      res = await fetch(host + path, { method: 'POST', headers: sign(body, keys), body, signal: AbortSignal.timeout(10_000) })
    } catch { throw new BiliError('连不上 B 站。') }
    const reply = await res.json().catch(() => undefined)
    if (typeof reply?.code !== 'number') throw new BiliError('B 站回了 ' + res.status)
    if (reply.code !== 0) throw new BiliError(`B 站说：${String(reply.message).slice(0, 100)}（${reply.code}）`, reply.code)
    return reply.data
  }

  async function begin(keys, signal) {
    await delay(Math.max(0, coolUntil - Date.now()), undefined, { signal })
    const data = await api('/v2/app/start', { code: keys.code, app_id: Number(keys.appId) }, keys)
    const game = data.game_info?.game_id || '' // 没上架的应用可能没有场次号，那就不用心跳
    if (game) write(gameFile, game)
    room = data.anchor_info?.room_id
    return { game, links: data.websocket_info.wss_link, auth: data.websocket_info.auth_body }
  }
  async function end(game, keys) {
    if (!game) return
    try {
      await api('/v2/app/end', { app_id: Number(keys.appId), game_id: game }, keys)
    } catch (err) {
      if (err.code === undefined) return // 没连上，留着场次号下次再关
    }
    rmSync(gameFile, { force: true })
    coolUntil = Date.now() + t.coolMs
  }

  function handle(message, game) {
    if (message.cmd === 'LIVE_OPEN_PLATFORM_INTERACTION_END') return message.data?.game_id === game
    if (accept(message)) received++
  }

  /** 连着的时候一直不返回；断了就抛出原因。 */
  function link({ game, auth }, url, keys, signal, ready) {
    const ws = new WebSocket(url)
    ws.binaryType = 'arraybuffer'
    const timers = []
    let heard = Date.now()
    let onAbort
    return new Promise((resolve, reject) => {
      const lost = (message, code) => reject(new BiliError(message, code))
      onAbort = () => lost('断开了')
      signal.addEventListener('abort', onAbort)
      ws.onopen = () => ws.send(pack(OP.auth, auth))
      ws.onerror = ws.onclose = () => lost('和 B 站的连接断了，正在重连。')
      ws.onmessage = ({ data }) => {
        heard = Date.now()
        try {
          for (const { op, body } of unpack(Buffer.from(data))) {
            if (op === OP.authReply) {
              if (JSON.parse(body).code !== 0) return lost('B 站没认这次连接，正在重开。', 7003)
              ws.send(pack(OP.beat))
              timers.push(setInterval(() => ws.send(pack(OP.beat)), t.wsBeat))
              ready()
            } else if (op === OP.message && handle(JSON.parse(body), game)) return lost('B 站关了这一场，正在重开。', 7003)
          }
        } catch { /* 看不懂的包跳过，不能因为一条弹幕断线 */ }
      }
      timers.push(setInterval(() => { if (Date.now() - heard > t.deadMs) lost('B 站很久没动静，正在重连。') }, t.deadMs / 4))
      if (game) {
        timers.push(setInterval(() => {
          api('/v2/app/heartbeat', { game_id: game }, keys).catch(err => { if (err.code === 7003) lost('这一场过期了，正在重开。', 7003) })
        }, t.appBeat))
      }
    }).finally(() => {
      signal.removeEventListener('abort', onAbort)
      timers.forEach(clearInterval)
      ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null
      ws.close()
    })
  }

  async function run(keys, signal) {
    let session
    let fails = 0
    const finish = async () => { const game = session?.game; session = undefined; await end(game, keys) }
    try {
      status = 'connecting'
      if (existsSync(gameFile)) await end(readFileSync(gameFile, 'utf8'), keys)
      while (!signal.aborted) {
        status = 'connecting'
        try {
          session ??= await begin(keys, signal)
          signal.throwIfAborted()
          await link(session, session.links[fails % session.links.length], keys, signal, () => { fails = 0; status = 'on'; error = undefined })
        } catch (err) {
          if (signal.aborted) return
          error = err instanceof BiliError ? err.message : 'B 站回的东西看不懂。'
          if (!passing(err.code)) return
          fails++
          if (err.code === 7003 || fails % 3 === 0) await finish()
        }
        status = 'waiting'
        await delay(Math.min(t.retryMs * 2 ** (fails - 1), 60_000), undefined, { signal }).catch(() => {})
      }
    } finally {
      await finish()
      status = 'off'
      running = undefined
    }
  }

  return {
    state() {
      const keys = load()
      return { status, error, room, received, saved: Object.fromEntries(FIELDS.map(f => [f, Boolean(keys[f])])) }
    },
    /** 空着的不动，填了的换掉 */
    save(input) {
      const keys = load()
      for (const f of FIELDS) {
        const value = String(input[f] ?? '').trim()
        if (!value) continue
        if (!/^[\x21-\x7e]{1,200}$/.test(value) || (f === 'appId' && !/^\d{1,15}$/.test(value))) throw new Error({ code: '身份码', appId: '项目 ID', keyId: 'access key ID', keySecret: 'access key secret' }[f] + '不像是对的，看看有没有多复制了什么。')
        keys[f] = value
      }
      write(keysFile, JSON.stringify(keys))
    },
    clear() {
      if (running) throw new Error('先断开 B 站。')
      rmSync(keysFile, { force: true })
    },
    connect() {
      if (running) throw new Error('已经在连了。')
      const keys = load()
      if (FIELDS.some(f => !keys[f])) throw new Error('四样都填好才能连 B 站。')
      error = room = undefined
      received = 0
      const abort = new AbortController()
      running = { abort, done: run(keys, abort.signal) }
    },
    async disconnect() {
      const now = running
      now?.abort.abort()
      await now?.done
      error = undefined
    },
  }
}
