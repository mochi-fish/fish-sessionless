import { createHash, randomUUID } from 'node:crypto'

// 直播用的会话。它和主会话是分开的，而且只许带三样东西进模型：
// 直播的系统提示（含公开交接单）、本场我们自己递的话、她自己说过的话。
// 玩游戏的那条会话多一样：我们给的那几个工具，和它们原样的结果。
// 前面几道是把别的东西拿掉；最后一道 check 看真正要发出去的请求，多一样就不发。

const digest = text => createHash('sha256').update(text).digest('hex')
const textOf = content => typeof content === 'string' ? content
  : (Array.isArray(content) ? content : []).map(b => b?.type === 'text' ? b.text : '\0' + b?.type).join('')

const DENIED = '直播里不能用这个工具。'

export class LeakError extends Error {}

/** 核对一次请求。不合格就抛 LeakError；信息里只写是哪一类，不带正文。 */
export function checkRequest(options, { system, sent, allowed = new Set() }) {
  if (options.system) throw new LeakError('请求里多了一段系统提示')
  const extra = (options.tools ?? []).filter(t => !allowed.has(t.name))
  if (extra.length) throw new LeakError('请求里带了工具：' + extra.map(t => t.name).join('、').slice(0, 200))
  let systems = 0
  const unknown = new Map() // 她自己编的工具名，DSH 回的只会是这两句
  for (const m of options.messages ?? []) {
    if (m.role === 'system') {
      systems++
      if (textOf(m.content).trim() !== system.trim()) throw new LeakError('系统提示和直播用的那份不一样')
    } else if (m.role === 'user') {
      if (!sent.has(digest(textOf(m.content)))) throw new LeakError('有一条不是直播递的消息')
    } else if (m.role === 'assistant') {
      for (const b of Array.isArray(m.content) ? m.content : []) {
        if (b?.type === 'tool-call' && allowed.size) {
          if (!allowed.has(b.name)) unknown.set(b.id, ['Error: ' + DENIED, `Error: unknown tool "${b.name}"`])
        } else if (b?.type !== 'text' && b?.type !== 'reasoning') throw new LeakError('她的消息里有文字以外的内容')
      }
    } else if (m.role === 'tool' && allowed.size) {
      const text = textOf(m.content)
      const known = unknown.get(m.toolCallId)?.includes(text) ?? sent.has(digest(text))
      if (!known) throw new LeakError('有一条工具结果不是我们给的')
    } else {
      throw new LeakError('有一条角色不认识的消息')
    }
  }
  if (systems !== 1) throw new LeakError('系统提示应该正好一份')
}

/**
 * 开一条直播会话。
 * on.text(turn, 增量)；on.end(turn, 原因)；on.leak(说明)。turn 是我们递话时发的号。
 * tools 缺省一个也没有。给了就只有这几个：{ name, description, parameters, run(参数, signal) → 文字 }；
 * 有工具时一轮会走好几步，每一步开始叫一次 on.step(turn)。
 */
export async function openSession(ctx, { dir, title, system, on, tools: given = [] }) {
  const sc = ctx.get('sessionController')
  const reg = ctx.get('workspaceRegistry')
  if (!sc?.create || !reg?.create) throw new Error('这个 DSH 没有建会话的服务。')

  const id = randomUUID()
  const sent = new Set()
  const offs = []
  const mine = agent => String(agent?.session?.id ?? '') === id
  const shadowed = new Set()
  const allowed = new Set(given.map(t => t.name))
  const results = new Map()
  const defs = given.map(({ name, description, parameters, run }) => ({
    name, description, parameters, host: 'independent',
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute(args, exec) {
      let text
      try { text = await run(args, exec.signal) } catch (err) { text = '没做成：' + err.message }
      results.set(exec.callId, text)
      return text
    },
    // 最后一道：不管中间谁改过结果，她看到的都是我们给的原话
    finalizeContent(exec) {
      const text = results.get(exec.callId) ?? '这次没调成，看看参数写对了没有。'
      results.delete(exec.callId)
      sent.add(digest(text))
      return [{ type: 'text', text }]
    },
  }))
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
    // 给这条会话换一个写死的工具总表，直播那条是空的。按名字一个个藏不行：
    // 有的插件（比如 Windows 上的 cua_run_code）把工具挂在会话自己那层，restrict 管不到
    const none = () => {}
    tools.setRoot({ register: () => none, include: () => none, get: name => defs.find(d => d.name === name), getAll: () => defs })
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
  offs.push(ctx.tools.guard(exec => mine(exec.agent) && !allowed.has(exec.name) ? DENIED : undefined))
  offs.push(ctx.on('llm/stream', (options, next) => {
    if (String(options.sessionId ?? '') !== id) return next()
    try {
      if (closed) throw new LeakError('直播已经收了')
      if (!sealed) throw new LeakError('直播会话没有封好')
      // 起标题、压缩这类附带的请求也不发：直播用不着
      if (options.purpose) throw new LeakError('附带的请求：' + options.purpose)
      checkRequest(options, { system, sent, allowed })
    } catch (err) {
      if (!options.purpose && !closed) on.leak(err.message)
      throw err
    }
    return next()
  }, { prepend: true }))
  offs.push(ctx.on('agent/assistant-stream', ({ agent, frame }) => {
    if (!mine(agent) || !current) return
    if (frame.type === 'start' && allowed.size) {
      current.attempt = frame.attemptId
      on.step(current.turn)
    } else if (frame.type === 'start') {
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
