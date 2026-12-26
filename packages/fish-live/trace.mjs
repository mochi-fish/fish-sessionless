// 给控制台看的「后台」：她收到什么、怎么想的、调了什么工具、花了多少 token。
// 只旁听 DSH 自己的会话事件，不改请求，也不拦工具。
//
// 接在主人已有的会话里播时，那条会话里还有主人的私聊。所以只记我们递话引起的那几轮：
// 一轮里只要混进了别处来的话，从那一刻起就不记了。

const OURS = /^(?:fish-live-|sys-(?:proactive|im)-live-)/ // session.mjs 和 attach.mjs 递话时用的编号
const MAX = 4000
const cut = text => text.length > MAX ? { text: text.slice(0, MAX), cut: text.length } : { text }
const textOf = content => typeof content === 'string' ? content : (Array.isArray(content) ? content : []).filter(b => b?.type === 'text').map(b => b.text).join('')
// 工具自己说没成的：MaiCraft 回 ok: false，我们的几个工具回「没……」
const REFUSED = /^(?:\{"ok":false|没(?:念出去|去做|发出去|做成)|Error:)/

/**
 * emit(一条场记)。watch(会话编号, lane) 开始旁听一条会话，lane 是 'talk'（说话的）或 'game'（动手的）。
 * 出来的有：ask 递给她的话（只记动手那面，说话那面由 show 记）、step 模型答的一步、tool 一次工具调用、fail 一轮没答完。
 */
export function createTrace(ctx, emit, now = Date.now) {
  const watched = new Map() // 会话编号 → { lane, model, window, round }

  const handle = {
    'turn/start': s => { s.round = { ours: undefined, calls: new Map() } },
    'user/message'(s, data) {
      const id = data?.source?.rpcId
      if (!s.round) return
      // 没有编号的：写明是人说的就当成主人的，这一轮不记；别的是宿主自己补的提醒
      if (id === undefined) { if (data?.source?.kind === 'user') s.round.ours = false; return }
      s.round.ours = OURS.test(id) && s.round.ours !== false
      if (s.round.ours && s.lane === 'game') emit({ type: 'ask', lane: s.lane, ...cut(textOf(data.content)) })
    },
    'request/header': (s, data) => { s.model = data?.header?.config?.model ?? s.model },
    'request/context'(s, data) { s.model = data?.model ?? s.model; s.window = data?.contextWindow },
    'step/start': s => { if (s.round) s.round.at = now() },
    'assistant/message'(s, { message, usage }) {
      const blocks = Array.isArray(message?.content) ? message.content : []
      const think = blocks.filter(b => b?.type === 'reasoning').map(b => b.text ?? '').join('')
      emit({
        type: 'step', lane: s.lane, model: s.model, window: s.window, ms: s.round.at && now() - s.round.at,
        ...cut(textOf(blocks)), ...think && { think: cut(think).text },
        // DSH 给的 inputTokens 不含命中缓存的
        ...usage && { in: usage.inputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0), cached: usage.cacheReadTokens ?? 0, out: usage.outputTokens },
      })
    },
    'tool/call': (s, { callId, name, arguments: args }) => { s.round.calls.set(callId, { name, args, at: now() }) },
    'tool/result'(s, { message, error }) {
      const call = s.round.calls.get(message?.toolCallId)
      if (!call) return
      s.round.calls.delete(message.toolCallId)
      const text = textOf(message.content)
      emit({ type: 'tool', lane: s.lane, name: call.name, args: cut(String(call.args ?? '')).text, ...cut(text), ms: now() - call.at, ok: !(message.isError || error || REFUSED.test(text)) })
    },
    'turn/end'(s, { reason }) {
      if (reason?.kind !== 'completed') emit({ type: 'fail', lane: s.lane, text: reason?.kind ?? 'unknown' })
      s.round = undefined
    },
  }
  const ANY = new Set(['turn/start', 'user/message', 'request/header', 'request/context', 'step/start'])

  const off = ctx.on?.('session/event', (session, event) => {
    const s = watched.get(String(session?.id ?? ''))
    if (!s || !Object.hasOwn(handle, event.type) || !ANY.has(event.type) && !s.round?.ours) {
      if (s && event.type === 'turn/end') s.round = undefined
      return
    }
    // 旁听出了错不能连累直播
    try { handle[event.type](s, event.data) } catch { /* 这一条不记 */ }
  })

  return {
    watch(id, lane) { if (id && !watched.has(String(id))) watched.set(String(id), { lane }) },
    clear() { watched.clear() },
    close() { off?.() },
  }
}
