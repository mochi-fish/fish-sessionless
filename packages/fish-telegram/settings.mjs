import { existsSync } from 'node:fs'
import { botApi, BotError } from './bot.mjs'
import { beginPair } from './pair.mjs'
import { directory, file, readAccount, saveAccount, updateOptions, setGuest, forgetAccount } from './account.mjs'
import { changeGroup, groupList } from './groups.mjs'

function problem(err) {
  if (err instanceof BotError) {
    if ([401, 404].includes(err.code)) return 'Token 无效，请从 BotFather 获取当前 Token。'
    if (err.code === 409) return '收信冲突。请停用另一个正在收信的程序，或为她单独建一个机器人。'
    if (err.wait) return 'Telegram 正在限流，请等 ' + err.wait + ' 秒。'
    return err.message
  }
  if (err.code || err instanceof SyntaxError) return '无法读写配对记录，请检查本机文件和权限。'
  return err.constructor === Error ? err.message : '操作未完成，请检查本机配置。'
}

/** need：桥缺了什么，没配对的时候也查得到 */
export function createControl(listen, bind, need = () => undefined) {
  let account, call, pairing, controller, running, error
  let status = { phase: 'unpaired' }
  let busy = false
  let asked = false // 这次收信问过桥没有
  let again = false // 桥又起来了一份，等着重新接
  let closed = false // 插件卸了，别再收

  function state() {
    const { ids, names } = groupList(directory, account?.bot)
    return {
      status, error, paired: existsSync(file), bridge: need(),
      pairing: pairing && { username: pairing.username, link: pairing.link, until: pairing.until },
      username: account?.username, guests: account?.guests ?? [],
      images: account?.images, groupImages: account?.groupImages, operations: account?.operations,
      paused: account?.paused, groups: ids.map(id => ({ id, ...names[id] })),
    }
  }

  function start() {
    error = undefined
    asked = false
    if (!existsSync(file)) { status = { phase: 'unpaired' }; return }
    try {
      account = readAccount()
      call = botApi(account.token)
      if (account.paused) { status = { phase: 'paused' }; return }
      receive()
    } catch (err) {
      status = { phase: 'error' }
      error = problem(err)
    }
  }

  function receive() {
    if (closed) return
    error = undefined
    asked = false
    const { signal } = controller = new AbortController()
    running = listen(account, call, adapter => { asked = true; return bind(adapter) }, signal, directory, info => { status = info }).catch(err => {
      if (signal.aborted) return
      status = { phase: 'error' }
      error = problem(err)
    })
  }

  async function stop() {
    controller?.abort()
    await running
    pairing = undefined
  }

  function close() {
    closed = true
    return stop()
  }

  /** 桥起来了一份：旧的收信停干净，再接到新的上。
   * 停的时候会等手上那一条递完、记下编号，所以同一个机器人不会有两处在收，也不会收两遍 */
  async function rebind() {
    again = true
    if (busy) return // 正在改设置，改完再接
    busy = true
    try {
      while (again) {
        again = false
        // 没配对、停着、正在连：还没问到桥，问的时候找到的就是新的。Telegram 那边不让收（Token 失效、别处在收）的，和桥无关，等主人来点重连
        if (!asked || status.phase === 'poll-stopped') break
        await stop()
        receive()
      }
    } finally {
      busy = false
    }
  }

  async function pair(token) {
    if (pairing || existsSync(file)) throw new Error('正在配对或已有机器人，请先取消或解除配对。')
    const api = botApi(token)
    const { signal } = controller = new AbortController()
    pairing = await beginPair(api, signal)
    error = undefined
    status = { phase: 'pairing' }
    running = pairing.wait().then(info => {
      if (signal.aborted) return
      saveAccount(token, info)
      pairing = undefined
      start()
    }).catch(err => {
      if (signal.aborted) return
      pairing = undefined
      status = { phase: 'unpaired' }
      error = problem(err)
    })
  }

  async function change(action, body) {
    if (busy) throw new Error('上一步还在执行，请稍后再试。')
    busy = true
    try {
      if (action === 'pair') {
        await pair(String(body.token ?? '').trim())
      } else if (action === 'cancel' && pairing) {
        await stop()
        start()
      } else if (action === 'forget' && body.confirm === true && existsSync(file)) {
        await stop()
        forgetAccount()
        account = call = undefined
        start()
      } else if (action === 'reconnect' && !pairing) {
        await stop()
        start()
      } else if (action === 'options' && account) {
        const { key, value } = body
        if (!['images', 'groupImages', 'operations', 'paused'].includes(key) || typeof value !== 'boolean') throw new Error('选项无效。')
        updateOptions({ [key]: value })
        account[key] = value
        if (key === 'paused' || key === 'operations') {
          await stop()
          start()
        }
      } else if (account && (action === 'addGuest' || action === 'removeGuest')) {
        setGuest(account, body.target, action === 'addGuest')
      } else if (account && (action === 'add' || action === 'remove')) {
        await changeGroup(call, account.bot, action, body.target)
      } else {
        throw new Error('当前配对状态不能进行这项操作。')
      }
      return state()
    } finally {
      busy = false
      if (again) rebind()
    }
  }
  return { start, close, state, change, rebind }
}

export function settingsHandler(ctx, control) {
  return async (req, res, peer) => {
    const send = (code, result) => {
      res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(JSON.stringify(result))
    }
    const reject = (code, error) => send(code, { error })
    const host = req.headers.host
    if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)) return reject(403, '请在 DSH 本机打开。')
    const url = new URL(req.url, 'http://' + host)
    if (req.headers.origin && !['http://' + host, 'https://' + host].includes(req.headers.origin)) return reject(403, '只接受本机同源请求。')
    if (peer === undefined) {
      const connection = ctx.get?.('connection')
      if (!connection?.admit) return reject(503, '当前宿主无法验证登录。')
      const auth = connection.admit({ headers: req.headers, method: req.method, url: url.href, socket: req.socket })
      peer = auth?.peer
    }
    if (!peer || peer.signal?.aborted !== false || peer.principal?.kind !== 'owner') return reject(403, '仅 DSH 主人可管理配对。')
    const action = url.pathname.slice('/api/fish-telegram/'.length)
    try {
      if (req.method === 'GET' && action === 'state') return send(200, control.state())
      if (req.method !== 'POST') return reject(405, '不支持此方法。')
      if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'])) return reject(415, '请使用 JSON。')
      const chunks = []
      let size = 0
      for await (const chunk of req) {
        size += chunk.length
        if (size > 4096) return reject(413, '请求过长。')
        chunks.push(chunk)
      }
      let body
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')) }
      catch { return reject(400, '无法读取提交的数据。') }
      if (peer.signal.aborted) return reject(403, '登录已失效。')
      send(200, await control.change(action, body))
    } catch (err) {
      reject(400, problem(err))
    }
  }
}
