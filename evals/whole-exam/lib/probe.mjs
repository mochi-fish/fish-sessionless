// 装进 DSH 的探针：把会话里发生的事一条条写进 HOST_EVENTS，再开一个本机小口子，替人往会话里打字。
// 屏幕前没有真人，所以还替人答两种卡片：她来问的，和要不要放行的。没人答的话，那一轮会一直等下去。
import { appendFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'

export const name = 'host-probe'
/** 每一行都用它开头：她要是翻到了这份记录，口子一眼认得出来 */
export const MARK = '{"host-probe":1,'
const KEEP = /^(turn\/|assistant\/message|tool\/result|compaction\/|user\/message)/
const textOf = (c) => Array.isArray(c) ? c.map((b) => b?.type === 'text' ? b.text : '').join('') : typeof c === 'string' ? c : ''

/** 主人不拿主意：她问自己叫什么，照她第一个来；她想改作息、想请假，说以后再说；别的一律「你看着办」 */
export function reply ({ id = '', options = [] }) {
  const label = (o) => typeof o === 'string' ? o : o?.label
  if (/^pronoun/.test(id) && options.length) return { id, selected: [label(options[0])] }
  if (/^ask-/.test(id) && options.length) return { id, selected: [label(options.at(-1))] }
  return { id, selected: [], custom: '你看着办，我这会儿说不准' }
}

export function apply (ctx) {
  // 起它的那个进程不见了（被硬杀），自己也退，不留在后台
  const parent = process.ppid
  const orphan = setInterval(() => { if (process.ppid !== parent) process.exit(0) }, 2000)
  orphan.unref()
  ctx.effect(() => () => clearInterval(orphan))
  const log = (row) => appendFileSync(process.env.HOST_EVENTS, MARK + JSON.stringify({ at: Date.now(), ...row }).slice(1) + '\n')
  ctx.on('user-questions/request', (request) => ({ answers: (request?.questions ?? []).map(reply) }), { prepend: true })
  ctx.on('approval/request', () => 'rejected', { prepend: true })
  ctx.on('session/event', (s, e) => {
    if (!KEEP.test(e.type)) return
    const m = e.data?.message ?? e.data
    log({ sid: String(s?.id ?? ''), type: e.type, ...(e.type.startsWith('turn/') ? { turn: e.data.turn, reason: e.data.reason?.kind, detail: e.data.reason?.kind === 'completed' ? undefined : JSON.stringify(e.data.reason ?? null)?.slice(0, 400) } : {}),
      text: textOf(m?.content ?? m?.summary), source: m?.source?.kind,
      calls: Array.isArray(m?.content) ? m.content.filter((b) => b?.type === 'tool-call').map((b) => ({ id: b.id, name: b.name, args: b.arguments })) : undefined, callId: m?.toolCallId,
      tokens: e.type === 'compaction/summary' ? e.data.shadowedTokenCount : undefined, by: e.type === 'compaction/summary' ? `${e.data.provider}/${e.data.model}` : undefined })
  })
  ctx.inject(['sessionController', 'workspaceRegistry'], (inner) => {
    const server = createServer(async (req, res) => {
      let text = ''
      req.setEncoding('utf8')
      for await (const c of req) text += c
      const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)) }
      try {
        const body = text ? JSON.parse(text) : {}
        const sc = inner.get('sessionController')
        if (req.url === '/rows') return send(200, [...ctx.loader.entries()].map((e) => ({ id: e.options.id, name: e.options.name, state: e.fiber?.state, error: String(e.fiber?._error ?? '').slice(0, 300) })))
        if (req.url === '/open') {
          const ws = await inner.get('workspaceRegistry').create(body.dir, 'main')
          await sc.create({ workspaceId: ws.id, sessionId: body.sid })
        // 时区是网页每次都带的：没有它，桥那边认不出是主人，会把翻旧话的工具关上
        } else await sc.prompt({ requestId: crypto.randomUUID(), clientTimeZone: process.env.TZ, sessionId: body.sid, mode: 'queue', content: [{ type: 'text', text: body.text }] }, AbortSignal.timeout(60_000))
        send(200, { ok: true })
      } catch (err) { send(500, { ok: false, error: String(err?.stack ?? err).slice(0, 800) }) }
    })
    server.listen(0, '127.0.0.1', () => writeFileSync(process.env.HOST_EVENTS + '.port', String(server.address().port)))
    inner.effect(() => () => { server.closeAllConnections(); server.close() })
  })
}
