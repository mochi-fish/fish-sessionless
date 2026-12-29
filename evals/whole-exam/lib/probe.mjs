// 装进 DSH 的探针：把会话里发生的事一条条写进 EXAM_EVENTS，再开一个本机小口子，替人往会话里打字。
import { appendFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'

export const name = 'exam-probe'
const KEEP = /^(turn\/|assistant\/message|tool\/result|compaction\/|user\/message)/
const textOf = (c) => Array.isArray(c) ? c.map((b) => b?.type === 'text' ? b.text : '').join('') : typeof c === 'string' ? c : ''

export function apply (ctx) {
  const log = (row) => appendFileSync(process.env.EXAM_EVENTS, JSON.stringify({ at: Date.now(), ...row }) + '\n')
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
      const reply = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)) }
      try {
        const body = text ? JSON.parse(text) : {}
        const sc = inner.get('sessionController')
        if (req.url === '/rows') return reply(200, [...ctx.loader.entries()].map((e) => ({ id: e.options.id, name: e.options.name, state: e.fiber?.state, error: String(e.fiber?._error ?? '').slice(0, 300) })))
        if (req.url === '/open') {
          const ws = await inner.get('workspaceRegistry').create(body.dir, 'exam')
          await sc.create({ workspaceId: ws.id, sessionId: body.sid })
        // 时区是网页每次都带的：没有它，桥那边认不出是主人，会把翻旧话的工具关上
        } else await sc.prompt({ requestId: crypto.randomUUID(), clientTimeZone: process.env.TZ, sessionId: body.sid, mode: 'queue', content: [{ type: 'text', text: body.text }] }, AbortSignal.timeout(60_000))
        reply(200, { ok: true })
      } catch (err) { reply(500, { ok: false, error: String(err?.stack ?? err).slice(0, 800) }) }
    })
    server.listen(0, '127.0.0.1', () => writeFileSync(process.env.EXAM_EVENTS + '.port', String(server.address().port)))
    inner.effect(() => () => { server.closeAllConnections(); server.close() })
  })
}
