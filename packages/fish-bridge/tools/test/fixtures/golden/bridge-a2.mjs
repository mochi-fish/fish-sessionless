// golden-request 测试用的小桥：和 bridge-a 只差一行注释，送出去的请求应该一样。
// 抬头里有主人的叫法（读身份配置）和当天日期（看 run-one 的钟拨死了没有）。另外往状态目录写一个状态文件。
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const LABEL = '桌面' // 和 bridge-a 只差这一行注释：请求应该一样

export function apply (ctx, config = {}) {
  const stateDir = config.stateDir ?? HERE
  let owner = '主人'
  try { owner = JSON.parse(readFileSync(config.identityFile ?? process.env.FISH_IDENTITY_FILE, 'utf8')).owner?.displayName ?? owner } catch { /* 没有就用缺省 */ }
  writeFileSync(join(stateDir, 'local-bridge.status.json'), JSON.stringify({ at: Date.now(), dir: HERE }))
  const mine = new WeakSet()
  ctx.inject(['llm'], (inner) => {
    inner.on('llm/stream', (options, next) => {
      if (mine.has(options) || !Array.isArray(options?.messages)) return next()
      const day = new Date().toISOString().slice(0, 10)
      let changed = false
      const messages = options.messages.map((m) => {
        if (m?.role !== 'user' || typeof m?.source?.clientTimeZone !== 'string') return m
        changed = true
        return { ...m, content: m.content.map((b) => (b?.type === 'text' ? { ...b, text: `（${LABEL} · ${owner} · ${day}）\n${b.text}` } : b)) }
      })
      if (!changed) return next()
      const fixed = { ...options, messages }
      mine.add(fixed)
      return inner.llm.stream(fixed)
    })
  })
}
