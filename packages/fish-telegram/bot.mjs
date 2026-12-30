// Keep credentials and Telegram error descriptions out of host errors and model replies.
export class BotError extends Error {
  constructor(code, wait) {
    super(code === 403 ? 'Telegram 拒绝发送，请检查机器人与收件人的会话或发言权限'
      : code === 400 ? 'Telegram 未能处理请求，请检查聊天 ID、消息长度或贴纸格式'
      : code === 429 ? 'Telegram 正在限流' + (wait ? `，请等 ${wait} 秒` : '')
      : code === 498 ? '这一轮被停下了' // 这个和下一个不是 Telegram 回的：还没发，这边先停了
      : code === 499 ? 'Telegram 已经断开'
      : code ? `Telegram API ${code}` : 'Telegram 连接失败，无法确认结果')
    this.code = code
    this.wait = wait
  }
}

export const TEXT_MAX = 4096
export const CAPTION_MAX = 1024

// 能断开的地方，先后就是喜好：空行、换行、句末、空格
const BREAKS = [
  /(?=\n\s*\n)/g, /(?=\n)/g,
  /(?<=[。！？…][」”』）》】]*)(?![。！？…」”』）》】])|(?<=[.!?]["')\]]*)(?=\s)/g,
  /(?=\s)/g,
]
const LETTERS = new Intl.Segmenter()

/** 超长的拆成几条，第一条最多 first，后面每条最多 4096。Telegram 按 UTF-16 数，和 length 一样；放得下的一个字不动 */
export function splitText(text, first = TEXT_MAX) {
  const parts = []
  let rest = text, max = first
  while (rest.length > max) {
    const near = rest.slice(0, max + 2)
    // 太靠前的不算，免得拆得太碎
    const last = spots => [...spots].findLast(m => m.index <= max && m.index > max / 2)?.index
    // 后半截里一处都没有才硬切，切在两个字之间，组合表情和带附加符号的字也算一个。一个字就占了大半条的，只保证编码不坏
    const at = BREAKS.map(re => last(near.matchAll(re))).find(Boolean) ?? last(LETTERS.segment(near)) ??
      (/[\ud800-\udbff]/.test(rest[max - 1]) ? max - 1 : max)
    const head = rest.slice(0, at).trimEnd()
    if (head) { parts.push(head); max = TEXT_MAX }
    rest = rest.slice(at).replace(/^(?:\s*\n| )/, '')
  }
  if (rest.trim() || !parts.length) parts.push(rest)
  return parts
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
