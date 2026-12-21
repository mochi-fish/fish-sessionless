// Keep credentials and Telegram error descriptions out of host errors and model replies.
export class BotError extends Error {
  constructor(code, wait) {
    super(code === 403 ? 'Telegram 拒绝发送，请检查机器人与收件人的会话或发言权限'
      : code === 400 ? 'Telegram 未能处理请求，请检查聊天 ID、消息长度或贴纸格式'
      : code ? `Telegram API ${code}` : 'Telegram 连接失败，无法确认结果')
    this.code = code
    this.wait = wait
  }
}

export function botApi(token) {
  if (!/^\d+:[\w-]{20,}$/.test(token)) throw new Error('请填写 BotFather 给机器人的完整 Token')
  const origin = 'https://api.telegram.org/bot' + token + '/'
  const call = async (method, params = {}, stop) => {
    const timeout = AbortSignal.timeout((method.toLowerCase() === 'getupdates' ? Math.max(0, Number(params.timeout) || 0) + 15 : params instanceof FormData ? 90 : 15) * 1000)
    const form = params instanceof FormData
    let reply
    try {
      const res = await fetch(origin + method, {
        method: 'POST', redirect: 'error',
        signal: stop ? AbortSignal.any([stop, timeout]) : timeout,
        headers: form ? undefined : { 'content-type': 'application/json' },
        body: form ? params : JSON.stringify(params),
      })
      reply = await res.json()
    } catch {
      throw new BotError()
    }
    if (reply?.ok !== true) throw new BotError(Number(reply?.error_code), Number(reply?.parameters?.retry_after))
    return reply.result
  }
  call.download = async (file, stop, max = 10 * 1024 * 1024) => {
    if (file.file_size > max) throw new BotError(413)
    const remote = await call('getFile', { file_id: file.file_id }, stop)
    if (remote.file_size > max || !/^[\w/-]+\.\w+$/.test(remote.file_path)) throw new BotError(400)
    try {
      const url = 'https://api.telegram.org/file/bot' + token + '/' + remote.file_path
      const res = await fetch(url, { redirect: 'error', signal: AbortSignal.any([stop, AbortSignal.timeout(15000)]) })
      if (!res.ok) throw new BotError(res.status)
      const chunks = []
      let n = 0
      for await (const chunk of res.body) {
        n += chunk.length
        if (n > max) throw new BotError(413)
        chunks.push(chunk)
      }
      if (!n) throw new BotError()
      return Buffer.concat(chunks)
    } catch (err) { throw err instanceof BotError ? err : new BotError() }
  }
  return call
}

export function fromPrivate(message) {
  return message?.chat?.type === 'private' && Number.isSafeInteger(message.from?.id) &&
    message.from.id > 0 && message.from.id === message.chat.id &&
    !message.from.is_bot && !message.sender_chat
}

export function bindOwner(update, code) {
  const m = update.message
  if (fromPrivate(m) && !m.forward_origin && !m.via_bot && m.text === '/start ' + code) {
    return { owner: m.from.id, offset: update.update_id + 1 }
  }
}
