// 站在 DSH 和模型中间的口子：记用量、管顶、录下来好接着跑。真的密钥只在这个进程的内存里，发出去那一刻才写上。
import { createHash } from 'node:crypto'
import { appendFileSync, mkdirSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname } from 'node:path'
import { PROXY_SUMMARY, callsOf, flat, parse, render, usageOf } from './wire.mjs'
import { BLOCK, samePrefix, tokens } from './meter.mjs'
import { jsonl } from './host.mjs'

/** 重跑同一段时，编号和时刻会变，别的字不变：把它们抹平再比 */
export const shape = (text) => createHash('sha256').update(text.replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, '#').replace(/\b(?=[a-z_-]*\d)[a-z0-9_-]{8,}\b/gi, '#').replace(/\d+/g, '0')).digest('hex').slice(0, 24)

export class Gateway {
  /** upstream：{ api, url, key } 是真模型；{ api, fake } 是假的，fake(读好的请求, 标签) 回 { text, calls } */
  constructor ({ upstream, meter, journal, resume = false }) {
    Object.assign(this, { upstream, meter, journal, n: 0, rows: [], recent: new Map(), stopped: undefined, tape: new Map(), watch: new Map() })
    mkdirSync(dirname(journal), { recursive: true })
    // 接着跑：以前花的照算进顶里；重来的那一段问到同样的，就拿录好的答，不再花钱
    for (const { rest, response, ...r } of resume ? jsonl(journal) : []) {
      if (r.begin) { this.rows = this.rows.filter((x) => x.tag !== r.begin); continue }
      this.rows.push(r)
      this.n = r.n + 1
      if (r.replayed) continue
      if (r.status !== 402) { meter.usd += r.usd; meter.requests++ }
      if (r.status === 200) this.tape.set(r.tag, [...this.tape.get(r.tag) ?? [], { ...r, response }])
    }
    this.server = createServer((req, res) => this.handle(req, res).catch((err) => {
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: String(err?.message ?? err).slice(0, 300) } }))
    }))
  }

  listen () { return new Promise((r) => this.server.listen(0, '127.0.0.1', () => { this.url = `http://127.0.0.1:${this.server.address().port}`; r(this) })) }
  close () { this.server.closeAllConnections(); this.server.close() }

  /** 从头走一遍这一段：上次走到一半的不算数，只留着录好的答案 */
  begin (tag) {
    this.rows = this.rows.filter((r) => r.tag !== tag)
    appendFileSync(this.journal, JSON.stringify({ begin: tag }) + '\n')
  }

  /** 这种装法多久没问过模型了，毫秒；还有没答完的就是 0 */
  quiet (set) {
    const mine = this.rows.filter((r) => r.tag.startsWith(set + '.'))
    return mine.some((r) => r.status === undefined) ? 0 : Date.now() - (mine.at(-1)?.end ?? 0)
  }

  async handle (req, res) {
    let raw = ''
    req.setEncoding('utf8') // 不设的话，一个汉字会被切在两块里变成乱码
    for await (const c of req) raw += c
    const api = /\/messages$/.test(req.url) ? 'deepseek' : /\/chat\/completions$/.test(req.url) ? 'openai-completions' : undefined
    if (req.method !== 'POST' || !api) { res.writeHead(404); return res.end('{}') }
    const tag = String(req.headers['x-api-key'] ?? req.headers.authorization ?? '').replace(/^Bearer /, '')
    const body = JSON.parse(raw)
    const asked = parse(api, body)
    const prompt = flat(asked)
    const [set] = tag.split('.')
    const near = this.recent.get(set) ?? []
    const best = near.reduce((a, r) => { const n = samePrefix(r.prompt, prompt); return n > a.same ? { same: n, base: r.n } : a }, { same: 0, base: null })
    const all = tokens(prompt)
    const hit = Math.floor(tokens(prompt.slice(0, best.same)) / BLOCK) * BLOCK
    const est = { hit, miss: all - hit }
    const n = this.n++
    // 上一步交的 compress 折成了几段：回执里写着
    const last = asked.messages.slice(asked.messages.findLastIndex((m) => m.role === 'assistant') + 1).flatMap((m) => m.results)
    const row = { n, tag, calls: [], folded: last.filter((r) => /^\[Compressed m/.test(r.text)).length, proxied: !asked.tools.length && PROXY_SUMMARY.test(prompt), at: new Date().toISOString(), key: shape(prompt), tools: asked.tools.length, est, base: best.base, same: best.same, rest: prompt.slice(best.same), usage: { hit: 0, miss: 0, out: 0 }, usd: 0 }
    this.rows.push(row)
    this.recent.set(set, [...near.slice(-11), { n, prompt }])
    this.watch.get(tag)?.(prompt, asked)
    const send = (status, type, text) => { if (!res.headersSent) res.writeHead(status, { 'content-type': type }); res.end(text) }
    const done = (more) => { Object.assign(row, more, { end: Date.now(), calls: callsOf(more.response ?? '') }); appendFileSync(this.journal, JSON.stringify(row) + '\n'); delete row.rest; delete row.response }

    const old = this.tape.get(tag)?.find((r) => !r.used && r.key === row.key)
    if (old) {
      old.used = true
      done({ status: 200, replayed: true, usage: old.usage, usd: old.usd, ms: old.ms, response: old.response })
      return send(200, 'text/event-stream', old.response)
    }
    // 先按最贵的占住：一个字都没命中缓存，回答写满。顶就真的冲不过去
    const worst = { hit: 0, miss: Math.ceil(all * 1.2), out: body.max_tokens ?? body.max_completion_tokens ?? 8192 }
    const why = this.stopped ?? this.meter.refuse(worst)
    if (why) {
      this.stopped = why
      done({ status: 402, usage: { hit: 0, miss: 0, out: 0 }, usd: 0 })
      return send(402, 'application/json', JSON.stringify({ type: 'error', error: { type: 'billing_error', message: '评测到顶了：' + why } }))
    }
    const settle = this.meter.hold(worst)
    const t0 = performance.now()
    const { fake, url, key } = this.upstream
    if (fake) {
      const answer = await fake(asked, tag)
      const usage = { ...est, out: tokens((answer.text ?? '') + JSON.stringify(answer.calls ?? [])) }
      const text = render(api, answer, usage, 'fake-' + n)
      done({ status: 200, usage, usd: settle(usage), ms: Math.round(performance.now() - t0), response: text })
      return send(200, 'text/event-stream', text)
    }
    const auth = api === 'deepseek' ? { 'x-api-key': key, 'anthropic-version': req.headers['anthropic-version'] ?? '2023-06-01', ...(req.headers['anthropic-beta'] && { 'anthropic-beta': req.headers['anthropic-beta'] }) } : { authorization: 'Bearer ' + key }
    // OpenAI 那种格式要点名要用量，不点名就不报
    const out = api === 'openai-completions' && body.stream ? JSON.stringify({ ...body, stream_options: { include_usage: true } }) : raw
    let text = ''
    let status = 0
    try {
      const up = await fetch(url.replace(/\/+$/, '') + (api === 'deepseek' ? '/v1/messages' : '/chat/completions'), { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json', ...auth }, body: out })
      status = up.status
      res.writeHead(status, { 'content-type': up.headers.get('content-type') ?? 'application/json' })
      const dec = new TextDecoder()
      for await (const c of up.body) { res.write(c); text += dec.decode(c, { stream: true }) }
      res.end()
    } finally {
      const usage = status === 200 ? usageOf(text) : { hit: 0, miss: 0, out: 0 }
      // 流断在半路也算问过，按估的记
      done({ status: status === 200 && !usage ? 0 : status, usage: usage ?? { ...est, out: tokens(text) }, usd: settle(usage ?? { ...est, out: tokens(text) }), ms: Math.round(performance.now() - t0), response: text })
    }
  }
}
