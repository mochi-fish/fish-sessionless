import { randomBytes } from 'node:crypto'
import { bindOwner } from './bot.mjs'

export async function beginPair(call, signal) {
  const bot = await call('getMe', {}, signal)
  if (!bot.is_bot || !/^[a-z0-9_]+$/i.test(bot.username)) throw new Error('没有找到可用的机器人')
  if ((await call('getWebhookInfo', {}, signal)).url) throw new Error('这个机器人正在使用 webhook。请换专用机器人，现有 webhook 保持原样。')
  const code = randomBytes(24).toString('base64url')
  const until = Date.now() + 600_000
  const link = 'https://t.me/' + bot.username + '?start=' + code
  return {
    link, until, username: bot.username,
    async wait() {
      let offset = 0
      while (Date.now() < until) {
        const timeout = Math.min(20, Math.ceil((until - Date.now()) / 1000))
        const updates = await call('getUpdates', { offset, timeout, allowed_updates: ['message'] }, signal)
        signal?.throwIfAborted()
        for (const update of updates) {
          const account = bindOwner(update, code)
          if (account && Date.now() < until) return { bot: bot.id, username: bot.username, ...account }
          offset = update.update_id + 1
        }
      }
      throw new Error('配对链接已过期。请重新配对。')
    },
  }
}
