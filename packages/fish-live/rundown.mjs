import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { clean } from './text.mjs'

// 流程单：这场分几段、每段讲什么、大约多久。主人在控制台上写，她讲完一段就自己往下走，主人也能随时切。

/** 她写在要念的话里的标记。不加新工具：她的工具清单一变，那条大会话的提示缓存就要整个重建 */
export const NEXT = '下一环节'

const listOf = raw => (Array.isArray(raw) ? raw : []).slice(0, 30).map(s => ({
  title: clean(s?.title, 40), note: clean(s?.note, 300), minutes: Math.min(600, Math.max(0, Math.round(Number(s?.minutes)) || 0)),
})).filter(s => s.title)

export function createRundown(directory, { now = Date.now } = {}) {
  const file = join(directory, 'rundown.json')
  let list = []
  try { list = listOf(JSON.parse(readFileSync(file, 'utf8'))) } catch { /* 没写过，或者文件坏了 */ }
  let running = [] // 这一场用的那份。播的时候改流程单，下一场才生效
  let at = -1
  let since = 0
  let nudged = false
  const last = () => at === running.length - 1

  const api = {
    get active() { return at >= 0 },
    save(raw) { list = listOf(raw); writeFileSync(file, JSON.stringify(list), { mode: 0o600 }) },
    begin() { running = list; at = -1; return running.length > 0 && api.go(0) },
    end() { at = -1; running = [] },
    /** 切到第几段。回答这一段；没有这一段就什么也不做 */
    go(i) {
      if (!Number.isInteger(i) || !running[i] || i === at) return
      at = i
      since = now()
      nudged = false
      return running[i]
    },
    next: () => api.active ? api.go(at + 1) : undefined,
    /** 递给她的话 */
    text() {
      const { title, note, minutes } = running[at]
      return `【导播】现在是第 ${at + 1} 个环节「${title}」${minutes ? `，大约 ${minutes} 分钟` : ''}。${note && '要讲的：' + note + '。'}`
        + (last() ? '这是最后一个环节。' : `讲够了想进下一个环节「${running[at + 1].title}」，就在要念的那句最前面写 [${NEXT}]，标记不念。`)
    },
    /** 到点了，只说一次 */
    due() {
      if (!api.active || nudged || !running[at].minutes || now() - since < running[at].minutes * 60_000) return
      nudged = true
      return `【导播】「${running[at].title}」的时间到了，收个尾${last() ? '。' : `，然后写 [${NEXT}] 进「${running[at + 1].title}」。`}`
    },
    state: () => ({ list, running, at, since: api.active ? since : undefined }),
  }
  return api
}
