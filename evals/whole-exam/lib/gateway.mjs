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

/** 一天、一夜、一批题最多问几次。平常四五十次；到了这个数多半是哪里在打转，别让它把别的装法的钱也花了 */
const RUNAWAY = 300
/** 没有一句完整的回答是停在半路的：流要有收尾，整段的要读得出来 */
const whole = (text) => text.trimStart().startsWith('{') ? !!usageOf(text) : /^event: message_stop|"type":\s*"message_stop"|^data: \[DONE\]/m.test(text)

/** 每种装法的家都在系统临时目录的这个目录下面，名字是一串认不出是谁的字 */
export const HOMES = /dsh-homes[/\\](\w+)/g

/** 根本没连上，那边没收到，不算钱 */
const OFFLINE = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT'])
/** 写到上限被截住的：算说完了，可是下次要重问 */
const CUT = /"(?:stop_reason|finish_reason)":\s*"(?:max_tokens|length)"/

export class Gateway {
  /**
   * upstream：{ url, key } 是真模型；{ fake } 是假的，fake(读好的请求, 标签) 回 { text, thinking, calls }。
   * model 是唯一许问的模型，问别的不转也不付钱。forbid 是考卷自己的东西才有的字，她的请求里有了，就是翻到考卷了。
   */
  constructor ({ upstream, meter, journal, resume = false, model, forbid = [], runaway = RUNAWAY }) {
    // 她的请求里要是有真密钥，多半是翻到了这个进程的环境，也一样停下
    forbid = upstream.key ? [...forbid, upstream.key] : forbid
    Object.assign(this, { upstream, meter, journal, model, forbid, runaway, n: 0, rows: [], recent: new Map(), stopped: undefined, tape: new Map(), watch: new Map(), wrong: new Map(), asked: new Map(), homes: new Map() })
    mkdirSync(dirname(journal), { recursive: true })
    // 接着跑：以前花的照算进顶里；重来的那一段问到同样的，就拿录好的答，不再花钱
    const sent = new Map()
    for (const { rest, response, ...r } of resume ? jsonl(journal) : []) {
      if (r.begin) { this.rows = this.rows.filter((x) => x.tag !== r.begin); continue }
      if (r.sent !== undefined) { sent.set(r.sent, r.usd); this.n = Math.max(this.n, r.sent + 1); continue }
      sent.delete(r.n)
      this.rows.push(r)
      this.n = Math.max(this.n, r.n + 1)
      if (r.replayed) continue
      if (r.status !== 402) { meter.usd += r.usd; meter.requests++ }
      this.record(r, response)
    }
    // 发出去了、没等到回来就被掐断的：那边多半照收，按最贵的算
    for (const usd of sent.values()) { meter.usd += usd; meter.requests++ }
    this.server = createServer((req, res) => this.handle(req, res).catch((err) => {
      // 已经回了一半的，直接掐断：接一段错误在后面，会被当成她说的话
      if (res.headersSent) return res.destroy()
      res.writeHead(502, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: this.hide(String(err?.message ?? err)).slice(0, 300) } }))
    }))
  }

  listen () { return new Promise((r) => this.server.listen(0, '127.0.0.1', () => { this.url = `http://127.0.0.1:${this.server.address().port}`; r(this) })) }
  close () { this.server.closeAllConnections(); this.server.close() }
  /** 有的服务报错时会把密钥念回来，日志里和给她的都抹掉 */
  hide (text) { return this.upstream.key ? text.replaceAll(this.upstream.key, '（密钥）') : text }

  /** 只录一句完整的好回答：断在半路的、报错的，下次要重问 */
  record (r, response, used = false) { if (r.status === 200 && r.whole && !r.cut && !r.replayed) this.tape.set(r.tag, [...this.tape.get(r.tag) ?? [], { ...r, response, used }]) }
  /** 录好的也不要了：翻到考卷、打转的那一段，照原样再放一遍还是那样 */
  forget (tag) { this.tape.delete(tag) }

  /** 从头走一遍这一段：上次走到一半的不算数，只留着录好的答案 */
  begin (tag) {
    for (const r of this.tape.get(tag) ?? []) r.used = false
    this.rows = this.rows.filter((r) => r.tag !== tag)
    this.asked.delete(tag)
    this.wrong.delete(tag)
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
    // via：是不是经过压缩代理来的，它转发时会带上这个头
    const row = { n, tag, calls: [], folded: last.filter((r) => /^\[Compressed m/.test(r.text)).length, proxied: !asked.tools.length && PROXY_SUMMARY.test(prompt), via: req.headers['x-bili-hop'] !== undefined, at: new Date().toISOString(), key: shape(prompt), tools: asked.tools.map((t) => t.name), est, base: best.base, same: best.same, rest: prompt.slice(best.same), usage: { hit: 0, miss: 0, out: 0 }, usd: 0 }
    this.rows.push(row)
    this.recent.set(set, [...near.slice(-11), { n, prompt }])
    this.watch.get(tag)?.(prompt, asked)
    const send = (status, type, text) => { if (!res.headersSent) res.writeHead(status, { 'content-type': type }); res.end(text) }
    const done = (more) => { Object.assign(row, more, { end: Date.now(), calls: callsOf(more.response ?? '') }); appendFileSync(this.journal, this.hide(JSON.stringify(row)) + '\n'); this.record(row, row.response, true); delete row.rest; delete row.response }
    const refuse = (why) => {
      done({ status: 402, usage: { hit: 0, miss: 0, out: 0 }, usd: 0 })
      return send(402, 'application/json', JSON.stringify({ type: 'error', error: { type: 'billing_error', message: '评测停了：' + why } }))
    }

    // 这一段不能要了：问了别的模型（价钱不对，考的也不是它）、翻到了考卷、没完没了
    const times = (this.asked.get(tag) ?? 0) + 1
    this.asked.set(tag, times)
    // homes 是每种装法的家叫什么：她的请求里有别人家的名字，就是翻到别人家去了
    const home = this.homes.get(set)
    const leak = this.forbid.find((s) => prompt.includes(s)) ?? [...this.homes.values()].find((s) => s !== home && prompt.includes(s)) ?? (home && [...prompt.matchAll(HOMES)].find((m) => m[1] !== home)?.[0])
    const wrong = this.wrong.get(tag) ?? (this.model && body.model !== this.model ? `问了别的模型 ${body.model}` : leak ? `翻到了考卷或者别的装法的东西：${leak}` : times > this.runaway ? `一段里问了 ${this.runaway} 次还没完` : undefined)
    if (wrong) { this.wrong.set(tag, this.hide(wrong)); return refuse(this.hide(wrong)) }

    // 梦要写话的编号、折要写段的编号：录好的回答里那些编号，这回的请求里也得有
    const fits = (r) => (r.response.match(/\bev_[0-9A-Z]{26}\b|\bm\d{5}\b/g) ?? []).every((id) => prompt.includes(id))
    const old = this.tape.get(tag)?.find((r) => !r.used && r.key === row.key && fits(r))
    if (old) {
      old.used = true
      done({ status: 200, whole: true, replayed: true, usage: old.usage, usd: old.usd, ms: old.ms, response: old.response })
      return send(200, 'text/event-stream', old.response)
    }
    // 先按最贵的占住：一个字都没命中缓存，回答写满。顶就真的冲不过去。按原样的整个请求数，读的时候没认出来的也算在里面
    const worst = { hit: 0, miss: Math.ceil(tokens(raw) * 1.2), out: body.max_tokens ?? body.max_completion_tokens ?? 8192 }
    const why = this.stopped ?? this.meter.refuse(worst)
    if (why) { this.stopped = why; return refuse(why) }
    const settle = this.meter.hold(worst)
    // 发出去之前先记一笔：这个进程这时候被杀了，接着跑时也知道花过
    appendFileSync(this.journal, JSON.stringify({ sent: n, tag, usd: settle.usd }) + '\n')
    const t0 = performance.now()
    const { fake, url, key } = this.upstream
    if (fake) {
      let answer
      try { answer = await fake(asked, tag) } catch (err) { done({ status: 500, usd: settle({ hit: 0, miss: 0, out: 0 }) }); throw err }
      const think = tokens(answer.thinking ?? '')
      const usage = { ...est, out: think + tokens((answer.text ?? '') + JSON.stringify(answer.calls ?? [])) }
      const text = render(api, answer, usage, 'fake-' + n)
      done({ status: 200, whole: true, usage, think, usd: settle(usage), ms: Math.round(performance.now() - t0), response: text })
      return send(200, 'text/event-stream', text)
    }
    const auth = api === 'deepseek' ? { 'x-api-key': key, 'anthropic-version': req.headers['anthropic-version'] ?? '2023-06-01', ...(req.headers['anthropic-beta'] && { 'anthropic-beta': req.headers['anthropic-beta'] }) } : { authorization: 'Bearer ' + key }
    // OpenAI 那种格式要点名要用量，不点名就不报
    const out = api === 'openai-completions' && body.stream ? JSON.stringify({ ...body, stream_options: { include_usage: true } }) : raw
    let text = ''
    let status = 0
    let sent = true
    try {
      const up = await fetch(url.replace(/\/+$/, '') + (api === 'deepseek' ? '/v1/messages' : '/chat/completions'), { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json', ...auth }, body: out })
        .catch((err) => { sent = !OFFLINE.has(err.cause?.code); throw err })
      status = up.status
      // 那边忙的时候会说过多久再来，要带给 DSH
      const head = Object.fromEntries(['content-type', 'retry-after'].filter((k) => up.headers.has(k)).map((k) => [k, up.headers.get(k)]))
      if (status !== 200) {
        // 「你的密钥 ****abcd 不对」这种，尾巴也抹掉
        text = this.hide(await up.text()).replace(/\*{3,}[\w-]+/g, '****')
        res.writeHead(status, head)
        res.end(text)
        return
      }
      res.writeHead(status, head)
      const dec = new TextDecoder()
      for await (const c of up.body) { res.write(c); text += dec.decode(c, { stream: true }) }
      res.end()
    } finally {
      const said = status === 200 ? usageOf(text) : { hit: 0, miss: 0, out: 0 }
      const full = status === 200 && whole(text) && said !== undefined
      // 流断在半路、没报用量的也算问过：当成一个字都没命中，写了多少按收到的字数
      const usage = !sent ? { hit: 0, miss: 0, out: 0 } : status === 0 || (status === 200 && !full) ? { hit: said?.hit ?? 0, miss: said ? said.miss : all, out: Math.max(said?.out ?? 0, tokens(text)) } : said
      done({ status: status === 200 && !full ? 0 : status, whole: full, ...(CUT.test(text) && { cut: true }), usage, usd: settle(usage), ms: Math.round(performance.now() - t0), response: text })
    }
  }
}
