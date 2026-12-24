import { createHash, randomUUID } from 'node:crypto'

// 直播会话。它和主会话是两条会话，而且只许带三样东西进模型：
// 直播的系统提示（含公开交接单）、本场我们自己递的话、她自己说过的话。
// 前面几道是把别的东西拿掉；最后一道 check 看真正要发出去的请求，多一样就不发。

const digest = text => createHash('sha256').update(text).digest('hex')
const textOf = content => typeof content === 'string' ? content
  : (Array.isArray(content) ? content : []).map(b => b?.type === 'text' ? b.text : '\0' + b?.type).join('')

export class LeakError extends Error {}

/** 核对一次请求。不合格就抛 LeakError；信息里只写是哪一类，不带正文。 */
export function checkRequest(options, { system, sent }) {
  if (options.system) throw new LeakError('请求里多了一段系统提示')
  if (options.tools?.length) throw new LeakError('请求里带了工具：' + options.tools.map(t => t.name).join('、').slice(0, 200))
  let systems = 0
  for (const m of options.messages ?? []) {
    if (m.role === 'system') {
      systems++
      if (textOf(m.content).trim() !== system.trim()) throw new LeakError('系统提示和直播用的那份不一样')
    } else if (m.role === 'user') {
      if (!sent.has(digest(textOf(m.content)))) throw new LeakError('有一条不是直播递的消息')
    } else if (m.role === 'assistant') {
      if ((m.content ?? []).some?.(b => b?.type !== 'text' && b?.type !== 'reasoning')) throw new LeakError('她的消息里有文字以外的内容')
    } else {
      throw new LeakError('有一条角色不认识的消息')
    }
  }
  if (systems !== 1) throw new LeakError('系统提示应该正好一份')
}

/**
 * 开一条直播会话。
 * on.text(turn, 增量)；on.end(turn, 原因)；on.leak(说明)。turn 是我们递话时发的号。
 */
export async function openSession(ctx, { dir, title, system, on }) {
  const sc = ctx.get('sessionController')
  const reg = ctx.get('workspaceRegistry')
  if (!sc?.create || !reg?.create) throw new Error('这个 DSH 没有建会话的服务。')

  const id = randomUUID()
  const sent = new Set()
  const offs = []
  const mine = agent => String(agent?.session?.id ?? '') === id
  const shadowed = new Set()
  let prompt // 直播会话自己那层的 systemPrompt
  let sealed = false
  let closed = false
  let current // 正在答的那一轮：{ turn, attempt, spoke }

  offs.push(ctx.on('agent/created', ({ agent }) => {
    if (!mine(agent)) return
    const { systemPrompt, tools } = agent.ctx
    // complete 段：别的插件在组装时加的、改的都不算数
    systemPrompt.section({ name: 'fish-live', order: 0, text: system, interpolate: false, complete: true })
    systemPrompt.suppressRuntimeContext()
    const denied = new Set()
    const hide = () => {
      // run_code 是 DSH 程序式调用工具的入口，restrict 点它的名会直接抛错，所以跳过。
      // 真在请求里出现了，由 checkRequest 拦下停播
      const names = tools.getAll(agent).map(t => t.name).filter(n => n !== 'run_code' && !denied.has(n))
      if (!names.length) return
      for (const n of names) denied.add(n)
      tools.restrict({ deny: names })
    }
    hide()
    agent.ctx.on('tools/change', hide)
    prompt = systemPrompt
    sealed = true
  }))
  offs.push(ctx.on('system-prompt/assemble', async (assembly, context, next) => {
    const out = await next()
    if (String(context.session?.id ?? '') !== id) return out
    // 标了 required 的运行信息（工作目录、代理名这些）压不住，发请求前宿主还会补回来。用同名的空段盖掉
    for (const { name } of out.contexts) {
      if (shadowed.has(name) || !prompt) continue
      shadowed.add(name)
      prompt.context({ name, order: 0, text: '' })
    }
    return { ...out, contexts: [] }
  }, { prepend: true }))
  offs.push(ctx.on('agent/pre-step', async ({ agent }, next) => {
    const decision = await next()
    if (!mine(agent) || decision.kind === 'reject') return decision
    return { ...decision, messages: decision.messages.filter(m => sent.has(digest(textOf(m.content)))) }
  }, { prepend: true }))
  offs.push(ctx.tools.guard(exec => mine(exec.agent) ? '直播里不能用工具。' : undefined))
  offs.push(ctx.on('llm/stream', (options, next) => {
    if (String(options.sessionId ?? '') !== id) return next()
    try {
      if (closed) throw new LeakError('直播已经收了')
      if (!sealed) throw new LeakError('直播会话没有封好')
      // 起标题、压缩这类附带的请求也不发：直播用不着
      if (options.purpose) throw new LeakError('附带的请求：' + options.purpose)
      checkRequest(options, { system, sent })
    } catch (err) {
      if (!options.purpose && !closed) on.leak(err.message)
      throw err
    }
    return next()
  }, { prepend: true }))
  offs.push(ctx.on('agent/assistant-stream', ({ agent, frame }) => {
    if (!mine(agent) || !current) return
    if (frame.type === 'start') {
      // 已经念出去半截又重试的，不从头再念一遍
      current.attempt = current.spoke ? undefined : frame.attemptId
    } else if (frame.type === 'chunk' && frame.attemptId === current.attempt && frame.chunk.type === 'text-delta') {
      current.spoke = true
      on.text(current.turn, frame.chunk.text)
    }
  }))
  offs.push(ctx.on('session/event', (session, event) => {
    if (String(session?.id ?? '') !== id || event.type !== 'turn/end' || !current) return
    const { turn } = current
    current = undefined
    on.end(turn, event.data.reason?.kind ?? 'unknown')
  }))

  const stop = async () => {
    try { await sc.cancel({ sessionId: id }) } catch { /* 没在答，不用停 */ }
  }
  const close = async () => {
    if (closed) return
    closed = true
    current = undefined
    await stop()
    for (const off of offs.reverse()) off()
  }

  try {
    const ws = await reg.create(dir, '直播')
    const created = await sc.create({ workspaceId: ws.id, sessionId: id })
    if (String(created.sessionId) !== id) throw new Error('DSH 没有给新会话，直播不开。')
    await sc.rename({ sessionId: id, title }).catch(() => {})
  } catch (err) {
    await close()
    throw err
  }

  return {
    id,
    async say(turn, text) {
      if (closed || current) throw new Error('上一轮还没答完。')
      current = { turn }
      sent.add(digest(text))
      try {
        await sc.prompt({ requestId: 'fish-live-' + randomUUID(), sessionId: id, mode: 'queue', content: [{ type: 'text', text }] }, AbortSignal.timeout(60_000))
      } catch (err) {
        current = undefined
        throw err
      }
    },
    async cancel() {
      if (current) await stop()
    },
    close,
  }
}
